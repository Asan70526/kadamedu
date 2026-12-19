# Retired: local API tunnel

Production no longer runs through a local Nest process or Cloudflare Tunnel.
The API is the `kadamedu-api-v2` Worker at `https://api.kadamedu.site`; CRM and
website deployments call it directly or through the CRM same-origin proxy.

The old Windows startup tasks (`KADAMEDU-API`, `KADAMEDU-Tunnel`, and
`KADAMEDU-SyncWorkers`) are disabled. Do not install or start them for
production. Local scripts in this folder are retained only as historical
development tooling.
