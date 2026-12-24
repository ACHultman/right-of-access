import type { RegimeId } from "./law.js";

/**
 * Which law gives the right of access for a given organization. The answer
 * is a regime this tool covers, or a plain "not covered" with the reason.
 * Each line of reasoning names the passages it rests on.
 */

export type OrgType = "private" | "federal_public" | "bc_public" | "other_public";
export type FederallyRegulated = "yes" | "no" | "unsure";
export type Place = "bc" | "alberta" | "quebec" | "territory" | "other_province" | "outside_canada";
export type Relationship = "customer" | "employee";

export const ORG_TYPES: readonly OrgType[] = ["private", "federal_public", "bc_public", "other_public"];
export const FEDERALLY_REGULATED: readonly FederallyRegulated[] = ["yes", "no", "unsure"];
export const PLACES: readonly Place[] = ["bc", "alberta", "quebec", "territory", "other_province", "outside_canada"];
export const RELATIONSHIPS: readonly Relationship[] = ["customer", "employee"];

export interface Situation {
  orgType: OrgType;
  /** Private organizations only. A bank, airline, phone or internet company, railway, broadcaster. */
  federallyRegulated?: FederallyRegulated | undefined;
  /** Private organizations only. Where the organization dealt with you. */
  place?: Place | undefined;
  /** Private organizations only. Defaults to "customer". */
  relationship?: Relationship | undefined;
}

export interface Reason {
  /** A key in the locale file, under "reason.". */
  key: string;
  /** Statement ids in src/data/law.json. */
  basis: string[];
}

export interface Decision {
  /** null: this tool does not cover the law that applies, or no law I can point to applies. */
  regime: RegimeId | null;
  /** "clear": the sources say so in terms. "likely": it usually is, and the reasons say when it is not. "unclear": case by case. */
  confidence: "clear" | "likely" | "unclear";
  reasons: Reason[];
  /** Ids from `unclear` in src/data/law.json. */
  unclear: string[];
  /** Still needed before an answer can be given. */
  missing: ("federallyRegulated" | "place")[];
}

const none = (reasons: Reason[], unclear: string[] = []): Decision => ({ regime: null, confidence: "clear", reasons, unclear, missing: [] });

export function decide(situation: Situation): Decision {
  switch (situation.orgType) {
    case "federal_public":
      return {
        regime: "privacy_act",
        confidence: "clear",
        reasons: [
          { key: "federal_public", basis: ["pa.right", "pipeda.not_government"] },
          { key: "federal_public_who", basis: ["pa.present_in_canada", "pa.outside_canada"] },
        ],
        unclear: ["privacy_act_form"],
        missing: [],
      };
    case "bc_public":
      return {
        regime: "bc_fippa",
        confidence: "clear",
        reasons: [{ key: "bc_public", basis: ["fippa.right", "fippa.public_body", "fippa.local_public_body"] }],
        unclear: [],
        missing: [],
      };
    case "other_public":
      return none([{ key: "other_public", basis: [] }]);
    case "private":
      break;
  }

  const relationship = situation.relationship ?? "customer";
  const missing: Decision["missing"] = [];
  if (situation.federallyRegulated === undefined) missing.push("federallyRegulated");
  if (situation.federallyRegulated !== "yes" && situation.place === undefined) missing.push("place");
  if (missing.length > 0) return { regime: null, confidence: "unclear", reasons: [], unclear: [], missing };

  if (situation.federallyRegulated === "yes") {
    return {
      regime: "pipeda",
      confidence: "clear",
      reasons: [
        { key: "fwub", basis: ["pipeda.fwub", "pipeda.fwub_bank", "pipeda.fwub_air", "pipeda.fwub_radio", "opc.fwub_examples"] },
        relationship === "employee" ? { key: "fwub_employee", basis: ["pipeda.applies_employee"] } : { key: "commercial", basis: ["pipeda.applies_commercial"] },
        { key: "fwub_not_provincial", basis: ["pipeda_bc_order.exempt", "pipa.not_federal"] },
      ],
      unclear: [],
      missing: [],
    };
  }

  const unsure: Reason[] = situation.federallyRegulated === "unsure" ? [{ key: "fwub_unsure", basis: ["pipeda.fwub", "opc.fwub_examples"] }] : [];

  switch (situation.place) {
    case "bc":
      return {
        regime: "bc_pipa",
        confidence: situation.federallyRegulated === "unsure" ? "likely" : "likely",
        reasons: [
          ...unsure,
          { key: "bc_private", basis: ["pipa.applies", "pipa.organization", "pipeda_bc_order.exempt", "opc.similar_provinces"] },
          ...(relationship === "employee" ? [{ key: "bc_employee", basis: ["pipa.fee_employee"] }] : []),
          { key: "bc_borders", basis: ["opc.cross_border", "opc.case_by_case"] },
        ],
        unclear: ["which_law_borders"],
        missing: [],
      };
    case "alberta":
    case "quebec":
      return none([...unsure, { key: situation.place === "alberta" ? "alberta" : "quebec", basis: ["opc.similar_provinces"] }], ["which_law_borders"]);
    case "territory":
      return {
        regime: "pipeda",
        confidence: "likely",
        reasons: [
          { key: "territory", basis: ["opc.territories"] },
          relationship === "employee" ? { key: "fwub_employee", basis: ["pipeda.applies_employee"] } : { key: "commercial", basis: ["pipeda.applies_commercial"] },
        ],
        unclear: [],
        missing: [],
      };
    case "other_province":
      if (relationship === "employee") {
        return none([...unsure, { key: "employee_not_covered", basis: ["pipeda.applies_employee", "pipeda.applies_commercial"] }]);
      }
      return {
        regime: "pipeda",
        confidence: "likely",
        reasons: [...unsure, { key: "other_province", basis: ["pipeda.applies_commercial", "opc.similar_provinces"] }, { key: "commercial_only", basis: ["pipeda.applies_commercial"] }, { key: "health", basis: ["opc.health_laws"] }],
        unclear: [],
        missing: [],
      };
    case "outside_canada":
    default:
      if (relationship === "employee") {
        return none([...unsure, { key: "employee_not_covered", basis: ["pipeda.applies_employee", "pipeda.applies_commercial"] }], ["which_law_outside_canada"]);
      }
      return {
        regime: "pipeda",
        confidence: "unclear",
        reasons: [...unsure, { key: "outside_canada", basis: ["opc.cross_border", "opc.case_by_case"] }, { key: "commercial_only", basis: ["pipeda.applies_commercial"] }],
        unclear: ["which_law_outside_canada", "which_law_borders"],
        missing: [],
      };
  }
}
