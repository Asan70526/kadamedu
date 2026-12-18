"""
KADAMEDU ig-bridge: Instagram Direct for the CRM through the office computer (instagrapi).

Same scheme as wa-bridge:
  socket   WebSocket /ig-bridge/socket (through the API) wakes us up and passes commands from
           the CRM: login (username + password, kept in memory only), code, approved, retry,
           logout, and «outbox has messages».
  inbound  Direct inbox + «Запросы» are checked every 20–40 s (random) → POST /ig-bridge/messages.
           The API dedupes by Instagram message id; after a pause the bridge continues from the
           newest message the API already has (GET /ig-bridge/cursor).
  outbound GET /ig-bridge/outbox (the API applies the hourly limit and drops replies older than
           3 days) → send → POST /ig-bridge/outbox/<id>. AI replies wait 10–40 s first.
  status   POST /ig-bridge/status: CONNECTED / NEED_CODE / NEED_APPROVAL / BLOCKED /
           SESSION_EXPIRED / LOGGED_OUT / ...

On disk (session/ folder): session.json (Instagram session), device.json (one fixed «device»,
never regenerated) and pause.json (when Instagram asked us to stop). The password is never written.
"""

from __future__ import annotations

import contextlib
import io
import json
import logging
import os
import queue
import random
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import requests
from instagrapi import Client
from instagrapi.exceptions import (
    BadCredentials,
    BadPassword,
    ChallengeError,
    ChallengeRequired,
    ClientConnectionError,
    ClientError,
    ClientThrottledError,
    FeedbackRequired,
    LoginRequired,
    PleaseWaitFewMinutes,
    RateLimitError,
    ReloginAttemptExceeded,
    SentryBlock,
    TwoFactorRequired,
)
from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect as ws_connect

ROOT = Path(__file__).resolve().parent


def load_env(path: Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


load_env(ROOT / ".env")

API_URL = os.environ.get("API_URL", "https://api.kadamedu.site/api/v1").rstrip("/")
SECRET = (os.environ.get("IG_BRIDGE_SECRET") or os.environ.get("WA_BRIDGE_SECRET") or "").strip()
SESSION_DIR = (ROOT / os.environ.get("SESSION_DIR", "session")).resolve()
SESSION_FILE = SESSION_DIR / "session.json"
DEVICE_FILE = SESSION_DIR / "device.json"
PAUSE_FILE = SESSION_DIR / "pause.json"

POLL_MIN, POLL_MAX = 20, 40
AI_DELAY_MIN, AI_DELAY_MAX = 10, 40
PAUSE_SECONDS = 30 * 60
#: A login waiting for a code / approval is forgotten (with the password) after this.
PENDING_LOGIN_TTL = 15 * 60
#: On the very first connection only the last day of Direct is imported.
FIRST_IMPORT_SECONDS = 24 * 60 * 60
THREADS_PER_POLL = 20
MESSAGES_PER_THREAD = 10

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [ig-bridge] %(message)s",
    stream=sys.stderr,
)
log = logging.getLogger("ig-bridge")
# instagrapi logs requests (and request bodies) at DEBUG; keep it quiet.
for name in ("instagrapi", "private_request", "public_request", "urllib3"):
    logging.getLogger(name).setLevel(logging.WARNING)

if not SECRET:
    log.error("IG_BRIDGE_SECRET / WA_BRIDGE_SECRET is not set (apps/ig-bridge/.env). Exiting.")
    sys.exit(1)

SESSION_DIR.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------------------------

http = requests.Session()
http.headers.update({"authorization": f"Bearer {SECRET}"})


def api(method: str, route: str, body: Any = None) -> dict:
    response = http.request(method, f"{API_URL}{route}", json=body, timeout=30)
    if response.status_code >= 400:
        raise RuntimeError(f"{method} {route} → HTTP {response.status_code} {response.text[:200]}")
    try:
        return response.json()
    except ValueError:
        return {}


# ---------------------------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------------------------


def read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def write_json(path: Path, value: dict) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def remove(path: Path) -> None:
    with contextlib.suppress(OSError):
        path.unlink()


# ---------------------------------------------------------------------------------------------
# Instagram client with one fixed «device»
# ---------------------------------------------------------------------------------------------


def device_profile() -> dict:
    """The same phone model / ids for every login (created once, never regenerated)."""
    saved = read_json(DEVICE_FILE)
    if saved and saved.get("uuids") and saved.get("device_settings"):
        return saved
    fresh = Client().get_settings()
    profile = {
        "uuids": fresh["uuids"],
        "device_settings": fresh["device_settings"],
        "user_agent": fresh["user_agent"],
    }
    write_json(DEVICE_FILE, profile)
    log.info("created device profile %s", profile["device_settings"].get("model"))
    return profile


def new_client() -> Client:
    client = Client(delay_range=[1, 3])
    profile = device_profile()
    client.set_device(profile["device_settings"])
    client.set_uuids(profile["uuids"])
    client.set_user_agent(profile["user_agent"])
    client.set_locale("ru_RU")
    client.set_country("KZ")
    client.set_country_code(7)
    client.set_timezone_offset(5 * 60 * 60)
    return client


def session_client() -> Client | None:
    if not SESSION_FILE.exists():
        return None
    client = new_client()
    try:
        client.load_settings(SESSION_FILE)
    except Exception:  # noqa: BLE001 - a broken file means «log in again»
        return None
    # The device stays the one from device.json even if the session file is older.
    profile = device_profile()
    client.set_device(profile["device_settings"])
    client.set_uuids(profile["uuids"])
    return client


#: Instagram asked us to slow down / stop for a while.
BLOCK_ERRORS = (FeedbackRequired, PleaseWaitFewMinutes, RateLimitError, ClientThrottledError, SentryBlock)


def ts(value: datetime) -> float:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.timestamp()


def message_payload(message: Any, me: str, peer: Any) -> dict | None:
    """Instagram Direct item → the API's message format (text, or a caption for media)."""
    kind = (message.item_type or "text").lower()
    text = (message.text or "").strip()
    mtype = "TEXT"
    if kind in ("action_log", "placeholder", "video_call_event", "expired_placeholder"):
        return None
    if kind == "text":
        pass
    elif kind in ("media", "raven_media", "visual_media"):
        media = message.media or (message.visual_media.media if getattr(message, "visual_media", None) else None)
        mtype = "VIDEO" if getattr(media, "media_type", 1) == 2 else "IMAGE"
    elif kind == "voice_media":
        mtype = "AUDIO"
    elif kind == "link":
        link = getattr(message, "link", None)
        text = text or (getattr(link, "text", "") or "") or "🔗 Ссылка"
    elif kind == "like":
        text = text or "❤️"
    elif kind == "animated_media":
        text = text or "GIF"
    elif kind in ("clip", "media_share", "xma_media_share", "reel_share", "story_share", "felix_share",
                  "xma_story_share", "xma_reel_share", "xma_clip", "generic_xma", "xma"):
        text = text or "🔗 Публикация из Instagram"
    elif not text:
        text = "📎 Вложение"
    if mtype == "TEXT" and not text:
        return None
    sender = str(message.user_id or "")
    from_me = sender == me
    return {
        "id": str(message.id),
        "threadId": str(message.thread_id or ""),
        "userId": str(peer.pk) if peer else sender,
        "username": (peer.username or "") if peer else "",
        "name": ((peer.full_name or "").strip() or (peer.username or "")) if peer else "",
        "fromMe": from_me,
        "text": text,
        "type": mtype,
        "timestamp": int(ts(message.timestamp)),
    }


NUMBER_KEY_HINTS = ("number", "digit", "nonce_code", "challenge_code", "match")


def walk_values(value: Any, path: str = "", depth: int = 0):
    """Every (path, scalar) in a login response, including JSON embedded in strings."""
    if depth > 40:
        return
    if isinstance(value, dict):
        for key, item in value.items():
            yield from walk_values(item, f"{path}.{key}", depth + 1)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from walk_values(item, f"{path}[{index}]", depth + 1)
    elif isinstance(value, str):
        text = value.strip()
        if text[:1] in "{[" and len(text) < 2_000_000:
            try:
                yield from walk_values(json.loads(text), path + "<json>", depth + 1)
                return
            except ValueError:
                pass
        yield path, value
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        yield path, value


def approval_number(outcome: Any) -> tuple[str | None, list[str]]:
    """The number Instagram shows the phone («нажмите на число, показанное на другом устройстве»).

    Returns the number (if found) and short, safe notes for the log: only paths whose names look
    like a number to match, with 1–3 digit values (never tokens, codes or passwords).
    """
    found: list[tuple[str, str]] = []
    for path, value in walk_values(outcome):
        name = path.lower()
        if not any(hint in name for hint in NUMBER_KEY_HINTS):
            continue
        text = str(value).strip()
        if text.isdigit() and 1 <= len(text) <= 3:
            found.append((path[-80:], text))
    notes = [f"{path}={value}" for path, value in found[:10]]
    two_digit = [value for _, value in found if len(value) == 2]
    return (two_digit[0] if two_digit else (found[0][1] if found else None)), notes


def log_caa_steps(client: Client, error: Exception) -> None:
    """Which login steps Instagram asked for (action names only — no tokens, codes or passwords)."""
    outcome = getattr(error, "caa_initial_outcome", None) or {}
    try:
        markers = client._caa_result_action_markers(outcome) if outcome else []
    except Exception:  # noqa: BLE001
        markers = []
    steps = sorted({marker.split(":", 1)[0] + ":" + marker.split(":", 1)[1][:60] for marker in markers})
    keys = sorted(outcome.keys()) if isinstance(outcome, dict) else []
    log.warning("login steps from Instagram: %s; outcome keys: %s", steps[:20], keys[:20])


# ---------------------------------------------------------------------------------------------
# The bridge (one worker thread owns the Instagram client)
# ---------------------------------------------------------------------------------------------


class Bridge:
    def __init__(self) -> None:
        self.events: queue.Queue[dict] = queue.Queue()
        self.codes: queue.Queue[str] = queue.Queue()
        self.waiting_for_challenge_code = False
        self.client: Client | None = None
        self.state = "DISCONNECTED"
        self.status: dict = {"state": "DISCONNECTED"}
        self.username = ""
        self.user_id = ""
        self.pending_login: dict | None = None  # {username, password, at} — memory only
        self.cursor: float | None = None
        self.seen: dict[str, float] = {}  # message ids already handed to the API / sent by us
        self.pending_threads: set[str] = set()
        self.next_poll = 0.0
        self.unsent_batch: list[dict] = []

    # --- status ----------------------------------------------------------------------------

    def report(self, state: str, **extra: Any) -> None:
        self.state = state
        self.status = {
            "state": state,
            "username": self.username or None,
            "userId": self.user_id or None,
            **{key: value for key, value in extra.items() if value is not None},
        }
        try:
            api("POST", "/ig-bridge/status", self.status)
        except Exception as error:  # noqa: BLE001
            log.warning("status not sent: %s", error)
        log.info("status %s%s", state, f" ({extra.get('message')})" if extra.get("message") else "")

    def pause(self, state: str, message: str, seconds: int = PAUSE_SECONDS) -> None:
        until = time.time() + seconds
        write_json(PAUSE_FILE, {"state": state, "message": message, "until": until})
        self.report(state, message=message, retryAt=int(until))

    def paused(self) -> dict | None:
        pause = read_json(PAUSE_FILE)
        if pause and pause.get("until", 0) > time.time():
            return pause
        return None

    # --- login -----------------------------------------------------------------------------

    def challenge_code(self, _username: str, choice: Any = None) -> str:
        """instagrapi asks for the SMS / e-mail code during login: wait for it from the CRM."""
        method = "email" if str(choice).endswith("EMAIL") else "sms"
        while not self.codes.empty():
            self.codes.get_nowait()
        self.waiting_for_challenge_code = True
        self.report("NEED_CODE", codeMethod=method)
        try:
            return self.codes.get(timeout=10 * 60).strip()
        except queue.Empty:
            return ""
        finally:
            self.waiting_for_challenge_code = False

    def finish_login(self, client: Client) -> None:
        client.dump_settings(SESSION_FILE)
        self.client = client
        self.user_id = str(client.user_id)
        self.username = client.username or self.username
        self.pending_login = None
        remove(PAUSE_FILE)
        self.cursor = None
        self.next_poll = time.time() + 3
        self.report("CONNECTED")

    def login(self, username: str, password: str, code: str = "") -> None:
        username = username.strip().lstrip("@")
        if self.username and username.lower() != self.username.lower():
            # Another account: start clean (the old channel stays in the CRM history).
            self.client = None
        self.username = username
        self.user_id = ""
        self.pending_login = {"username": username, "password": password, "at": time.time()}
        self.report("CONNECTING", message="Отправляю логин и пароль в Instagram…")
        client = new_client()
        client.challenge_code_handler = self.challenge_code
        try:
            # instagrapi prints entered codes to stdout: keep them out of the log.
            with contextlib.redirect_stdout(io.StringIO()):
                client.login(username, password, verification_code=code)
            self.finish_login(client)
        except TwoFactorRequired:
            self.client = client
            info = (client.last_json or {}).get("two_factor_info") or {}
            method = "totp" if info.get("totp_two_factor_on") and not info.get("sms_two_factor_on") else "sms"
            if code:
                self.report("NEED_CODE", codeMethod=method, message="Код не подошёл. Введите новый код.")
            else:
                self.report(
                    "NEED_CODE",
                    codeMethod=method,
                    codeHint=info.get("obfuscated_phone_number") or None,
                )
        except (BadPassword, BadCredentials):
            self.pending_login = None
            self.report("LOGIN_FAILED", message="Неверный логин или пароль Instagram.")
        except BLOCK_ERRORS as error:
            self.pending_login = None
            log.warning("login blocked: %s", type(error).__name__)
            log_caa_steps(client, error)
            self.pause("BLOCKED", "Instagram временно ограничил вход. Попробуйте позже.")
        except (ChallengeRequired, ChallengeError) as error:
            # Usually «Это были вы?» in the Instagram app on the phone.
            log.warning("login challenge: %s", type(error).__name__)
            self.report(
                "NEED_APPROVAL",
                message="Подтвердите вход в приложении Instagram на телефоне, затем нажмите «Я подтвердил».",
            )
        except ReloginAttemptExceeded:
            self.pending_login = None
            self.report("LOGIN_FAILED", message="Instagram не принял вход. Попробуйте позже.")
        except (ClientConnectionError, requests.RequestException) as error:
            self.report("LOGIN_FAILED", message=f"Нет связи с Instagram: {type(error).__name__}")
        except ClientError as error:
            log.warning("login failed: %s %s", type(error).__name__, str(error)[:200])
            log_caa_steps(client, error)
            outcome = getattr(error, "caa_initial_outcome", None)
            if outcome:
                # Instagram stopped the new login and asked the phone to confirm it (often «нажмите
                # на число, показанное на другом устройстве»): show that number in the CRM.
                number, notes = approval_number(outcome)
                log.warning("approval number %s; candidates: %s", "found" if number else "not found", notes)
                self.report(
                    "NEED_APPROVAL",
                    approvalNumber=number,
                    message=(
                        f"Instagram просит подтвердить вход на телефоне. Если там нужно выбрать число — нажмите {number}."
                        if number else
                        "Instagram просит подтвердить вход на телефоне. Если там просят выбрать число, закройте "
                        "это окно крестиком (не нажимайте «Нет, это не я») и нажмите здесь «Я подтвердил»."
                    ),
                )
                return
            self.pending_login = None
            self.report("LOGIN_FAILED", message="Instagram не принял вход. Попробуйте ещё раз позже.")

    def submit_code(self, code: str) -> None:
        login = self.pending_login
        if not login or time.time() - login["at"] > PENDING_LOGIN_TTL:
            self.pending_login = None
            self.report("LOGIN_FAILED", message="Время ожидания кода истекло. Войдите снова.")
            return
        self.login(login["username"], login["password"], code=code)

    def approved(self) -> None:
        login = self.pending_login
        if login and time.time() - login["at"] <= PENDING_LOGIN_TTL:
            self.report("CONNECTING", message="Повторяю вход после подтверждения…")
            self.login(login["username"], login["password"])
            return
        # Running session that Instagram wanted confirmed: just try it again.
        remove(PAUSE_FILE)
        self.resume_session()

    def resume_session(self) -> None:
        client = self.client or session_client()
        if client is None:
            self.report("LOGGED_OUT")
            return
        try:
            client.account_info()
        except LoginRequired:
            self.client = None
            self.report("SESSION_EXPIRED", message="Сессия Instagram истекла, войдите снова.")
            return
        except BLOCK_ERRORS:
            self.client = client
            self.pause("BLOCKED", "Временная блокировка Instagram, попробуйте позже.")
            return
        except (ChallengeRequired, ChallengeError):
            self.client = client
            self.pause(
                "NEED_APPROVAL",
                "Instagram просит подтвердить вход в приложении на телефоне, затем нажмите «Я подтвердил».",
            )
            return
        except (ClientConnectionError, requests.RequestException) as error:
            self.client = client
            log.warning("no connection to Instagram: %s", error)
            self.report("CONNECTING", message="Нет связи с Instagram, пробую снова…")
            self.next_poll = time.time() + 60
            return
        self.client = client
        self.user_id = str(client.user_id)
        self.username = client.username or self.username
        with contextlib.suppress(Exception):
            client.dump_settings(SESSION_FILE)
        remove(PAUSE_FILE)
        self.next_poll = time.time() + 3
        self.report("CONNECTED")

    def logout(self) -> None:
        if self.client is not None:
            with contextlib.suppress(Exception):
                self.client.logout()
        self.client = None
        self.pending_login = None
        remove(SESSION_FILE)
        remove(PAUSE_FILE)
        self.cursor = None
        self.seen.clear()
        self.report("LOGGED_OUT")
        self.username = ""
        self.user_id = ""

    # --- errors while connected --------------------------------------------------------------

    def on_instagram_error(self, error: Exception) -> bool:
        """Stop on Instagram's warnings instead of retrying. Returns True when handled."""
        if isinstance(error, LoginRequired):
            self.client = None
            self.report("SESSION_EXPIRED", message="Сессия Instagram истекла, войдите снова.")
            return True
        if isinstance(error, BLOCK_ERRORS):
            log.warning("Instagram asked to slow down: %s", type(error).__name__)
            self.pause("BLOCKED", "Временная блокировка Instagram, попробуйте позже.")
            return True
        if isinstance(error, (ChallengeRequired, ChallengeError)):
            self.pause(
                "NEED_APPROVAL",
                "Instagram просит подтвердить вход в приложении на телефоне, затем нажмите «Я подтвердил».",
            )
            return True
        return False

    # --- inbound -----------------------------------------------------------------------------

    def load_cursor(self) -> None:
        try:
            since = api("GET", "/ig-bridge/cursor").get("since")
        except Exception as error:  # noqa: BLE001
            log.warning("cursor not loaded: %s", error)
            return
        self.cursor = float(since) if since else time.time() - FIRST_IMPORT_SECONDS

    def poll_inbox(self) -> None:
        client = self.client
        if client is None:
            return
        if self.cursor is None:
            self.load_cursor()
            if self.cursor is None:
                return
        me = str(client.user_id)
        threads = client.direct_threads(amount=THREADS_PER_POLL, thread_message_limit=MESSAGES_PER_THREAD)
        pending = client.direct_pending_inbox(amount=THREADS_PER_POLL)
        self.pending_threads = {str(thread.id) for thread in pending}
        batch: list[dict] = list(self.unsent_batch)
        newest = self.cursor
        for thread in [*threads, *pending]:
            if thread.is_group or len(thread.users) != 1:
                continue  # group chats stay in Instagram
            if ts(thread.last_activity_at) <= self.cursor:
                continue
            messages = list(thread.messages)
            oldest = min((ts(item.timestamp) for item in messages), default=0)
            if len(messages) >= MESSAGES_PER_THREAD and oldest > self.cursor:
                # More was missed (computer was off): fetch the rest of the gap.
                messages = client.direct_messages(int(thread.id), amount=50)
            peer = thread.users[0]
            for message in messages:
                stamp = ts(message.timestamp)
                if stamp <= self.cursor or str(message.id) in self.seen:
                    continue
                if message.thread_id is None:
                    message.thread_id = int(thread.id)
                item = message_payload(message, me, peer)
                if item:
                    batch.append(item)
                newest = max(newest, stamp)
        if not batch:
            self.cursor = newest
            return
        batch.sort(key=lambda item: item["timestamp"])
        try:
            for start in range(0, len(batch), 100):
                api("POST", "/ig-bridge/messages", {
                    "accountId": me,
                    "username": self.username,
                    "messages": batch[start:start + 100],
                })
        except Exception as error:  # noqa: BLE001
            # Keep them and try again next round (the API dedupes by id).
            self.unsent_batch = batch[-500:]
            log.warning("inbound not delivered (%d): %s", len(batch), error)
            return
        self.unsent_batch = []
        now = time.time()
        for item in batch:
            self.seen[item["id"]] = now
        self.cursor = newest
        self.trim_seen()
        log.info("inbound: %d message(s)", len(batch))

    def trim_seen(self) -> None:
        if len(self.seen) > 5000:
            for key, _ in sorted(self.seen.items(), key=lambda pair: pair[1])[:2500]:
                self.seen.pop(key, None)

    # --- outbound ----------------------------------------------------------------------------

    def drain_outbox(self) -> None:
        client = self.client
        if client is None or self.state != "CONNECTED":
            return
        try:
            data = api("GET", "/ig-bridge/outbox")
        except Exception as error:  # noqa: BLE001
            log.warning("outbox not loaded: %s", error)
            return
        for item in data.get("messages", []):
            if self.client is None or self.state != "CONNECTED":
                return
            if item.get("aiGenerated"):
                created = datetime.fromisoformat(str(item["createdAt"]).replace("Z", "+00:00")).timestamp()
                wait = created + random.uniform(AI_DELAY_MIN, AI_DELAY_MAX) - time.time()
                if wait > 0:
                    time.sleep(wait)
            self.send_one(item)
            time.sleep(random.uniform(2, 5))

    def send_one(self, item: dict) -> None:
        client = self.client
        if client is None:
            return
        thread_id = str(item["threadId"])
        try:
            if thread_id in self.pending_threads:
                with contextlib.suppress(ClientError):
                    client.direct_pending_approve(int(thread_id))
                self.pending_threads.discard(thread_id)
            sent = client.direct_answer(int(thread_id), item["text"])
        except Exception as error:  # noqa: BLE001
            handled = isinstance(error, ClientError) and self.on_instagram_error(error)
            permanent = not handled and isinstance(error, ClientError) and not isinstance(error, ClientConnectionError)
            log.warning("send failed: %s %s", type(error).__name__, str(error)[:200])
            with contextlib.suppress(Exception):
                api("POST", f"/ig-bridge/outbox/{item['id']}", {
                    "ok": False,
                    "retry": not permanent,
                    "error": f"instagram:{type(error).__name__}"[:300],
                })
            return
        self.seen[str(sent.id)] = time.time()
        with contextlib.suppress(Exception):
            api("POST", f"/ig-bridge/outbox/{item['id']}", {"ok": True, "externalId": str(sent.id)})
        log.info("sent message %s", item["id"])

    # --- main loop ---------------------------------------------------------------------------

    def start(self) -> None:
        pause = self.paused()
        if not SESSION_FILE.exists():
            self.report("LOGGED_OUT")
            return
        if pause:
            self.client = session_client()
            if self.client is not None:
                self.username = self.client.username or ""
                self.user_id = str(self.client.user_id or "")
            self.report(pause["state"], message=pause.get("message"), retryAt=int(pause["until"]))
            return
        self.resume_session()

    def handle(self, event: dict) -> None:
        action = event.get("action")
        if action == "login":
            username, password = str(event.get("username") or ""), str(event.get("password") or "")
            if username and password:
                self.login(username, password)
        elif action == "code":
            self.submit_code(str(event.get("code") or "").replace(" ", ""))
        elif action == "approved":
            self.approved()
        elif action in ("retry", "start"):
            remove(PAUSE_FILE)
            self.resume_session()
        elif action == "logout":
            self.logout()
        elif action == "outbox":
            self.drain_outbox()
        elif action == "status":
            self.report(self.state, **{k: v for k, v in self.status.items() if k not in ("state", "username", "userId")})

    def run(self) -> None:
        self.start()
        while True:
            timeout = max(1.0, self.next_poll - time.time()) if self.state == "CONNECTED" else 30.0
            try:
                event = self.events.get(timeout=timeout)
            except queue.Empty:
                event = None
            if self.pending_login and time.time() - self.pending_login["at"] > PENDING_LOGIN_TTL:
                self.pending_login = None
                if self.state in ("NEED_CODE", "NEED_APPROVAL") and not SESSION_FILE.exists():
                    self.report("LOGIN_FAILED", message="Время ожидания кода истекло. Войдите снова.")
            if event is not None:
                try:
                    self.handle(event)
                except Exception as error:  # noqa: BLE001
                    log.exception("command %s failed: %s", event.get("action"), error)
                continue
            # Paused by Instagram: try again on our own once the 30 minutes are over.
            if self.state in ("BLOCKED", "NEED_APPROVAL") and not self.pending_login and not self.paused():
                if SESSION_FILE.exists():
                    log.info("pause is over, checking the session again")
                    self.resume_session()
                continue
            if self.state != "CONNECTED" or time.time() < self.next_poll:
                continue
            try:
                self.poll_inbox()
                self.drain_outbox()
            except ClientError as error:
                if not self.on_instagram_error(error):
                    log.warning("poll failed: %s %s", type(error).__name__, str(error)[:200])
            except Exception as error:  # noqa: BLE001
                log.warning("poll failed: %s %s", type(error).__name__, str(error)[:200])
            self.next_poll = time.time() + random.uniform(POLL_MIN, POLL_MAX)


# ---------------------------------------------------------------------------------------------
# WebSocket to the API (commands from the CRM)
# ---------------------------------------------------------------------------------------------


def socket_loop(bridge: Bridge) -> None:
    url = API_URL.replace("https://", "wss://").replace("http://", "ws://") + "/ig-bridge/socket"
    delay = 2.0
    while True:
        try:
            with ws_connect(url, additional_headers={"authorization": f"Bearer {SECRET}"}, open_timeout=20) as ws:
                log.info("linked to the CRM API")
                delay = 2.0
                bridge.events.put({"action": "status"})
                bridge.events.put({"action": "outbox"})
                while True:
                    try:
                        raw = ws.recv(timeout=25)
                    except TimeoutError:
                        ws.send(json.dumps({"event": "ping"}))
                        continue
                    try:
                        message = json.loads(raw)
                    except ValueError:
                        continue
                    event = message.get("event")
                    data = message.get("data") or {}
                    if event == "ig.outbox":
                        bridge.events.put({"action": "outbox"})
                    elif event == "ig.command" and data.get("action"):
                        if data["action"] == "code" and bridge.waiting_for_challenge_code:
                            bridge.codes.put(str(data.get("code") or "").replace(" ", ""))
                        else:
                            bridge.events.put(data)
        except (ConnectionClosed, OSError, TimeoutError) as error:
            log.warning("API socket closed: %s", error)
        except Exception as error:  # noqa: BLE001
            log.warning("API socket error: %s", error)
        time.sleep(delay)
        delay = min(delay * 2, 60.0)


def main() -> None:
    log.info("starting; API %s; session %s", API_URL, SESSION_DIR)
    bridge = Bridge()
    threading.Thread(target=socket_loop, args=(bridge,), daemon=True).start()
    bridge.run()


if __name__ == "__main__":
    main()
