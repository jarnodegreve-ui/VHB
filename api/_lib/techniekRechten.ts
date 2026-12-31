import { heeftRol, type Toegang } from "../../shared/toegang.js";
import type { Role } from "./types.js";

/**
 * Wie het techniekgedeelte mag: technieker, planner en admin. Een chauffeur met
 * "Ook technieker" telt mee; de regel daarvoor staat in shared/toegang.ts, zodat
 * app en API hetzelfde beslissen. Eén plek, voor het gele boek en voor de foto's
 * erbij: wie een melding in de lijst ziet, ziet ook haar foto, en niemand anders.
 */
export const TECHNIEK: Role[] = ["technieker", "planner", "admin"];
export const magTechniek = (wie: Toegang) => heeftRol(wie, TECHNIEK);
