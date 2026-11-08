export interface SiteSettings {
  id: string;
  orgName: string;
  tagline: string;
  description: string;
  phone: string;
  email: string;
  whatsapp: string;
  instagram: string;
  telegram: string;
  legalAddress: string;
  bin: string;
  workHours: string;
  updatedAt: string;
}

export interface Branch {
  id: string;
  name: string;
  slug: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  whatsapp: string;
  workHours: string;
  mapEmbedUrl: string | null;
  routeUrl: string | null;
  lat: number | null;
  lng: number | null;
  photos: string[];
}

export interface Program {
  id: string;
  title: string;
  slug: string;
  description: string;
  durationMonths: number | null;
  lessonsPerWeek: number | null;
  format: string;
  priceNote: string;
}

export interface Course {
  id: string;
  title: string;
  slug: string;
  shortDescription: string;
  description: string;
  ageFrom: number | null;
  ageTo: number | null;
  icon: string | null;
  coverImage: string | null;
  programs: Program[];
}

export interface Teacher {
  id: string;
  name: string;
  photo: string | null;
  bio: string;
  specialization: string;
  experienceYears: number | null;
  courses?: { id: string; title: string; slug: string }[];
}

export interface Testimonial {
  id: string;
  authorName: string;
  childName: string;
  text: string;
  rating: number;
  branch?: { id: string; name: string } | null;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
}

export interface SiteContent {
  settings: SiteSettings;
  branches: Branch[];
  courses: Course[];
  programs: Program[];
  teachers: Teacher[];
  testimonials: Testimonial[];
  faq: FaqItem[];
  available: boolean;
}
