// Flowcode's products, case studies and plays (copied from the repo's references/ folder,
// metrics checked against flowcode.com). The planner and the editor both read this.

import caps from "@/data/references/capabilities.json";

export interface Product {
  id: string;
  name: string;
  url: string;
  what_it_does: string;
  use_when: string;
}
export interface CaseStudy {
  id: string;
  brand: string;
  url: string;
  channel: string;
  what_they_did: string;
  metrics: string[];
  products_named: string[];
}
export interface Play {
  id: string;
  name: string;
  channels: string[];
  triggers: string[];
  play: string;
  products: string[];
  case_studies: string[];
  contact_roles: string[];
}

export const PRODUCTS = caps.products as unknown as Product[];
export const CASE_STUDIES = caps.case_studies as unknown as CaseStudy[];
export const PLAYS = caps.plays as unknown as Play[];
export const SCORING = caps.scoring as unknown as Record<string, unknown>;

export const PRODUCT_IDS = PRODUCTS.map((p) => p.id);
export const CASE_STUDY_IDS = CASE_STUDIES.map((c) => c.id);

export const productById = (id: string) => PRODUCTS.find((p) => p.id === id);
export const caseStudyById = (id: string | null) => (id ? CASE_STUDIES.find((c) => c.id === id) : undefined);

/** The capability sheet as compact JSON for prompts. Byte-stable, so it caches. */
export const CAPABILITIES_JSON = JSON.stringify({ products: PRODUCTS, case_studies: CASE_STUDIES, plays: PLAYS, scoring: SCORING });
