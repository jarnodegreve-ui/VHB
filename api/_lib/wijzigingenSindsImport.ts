import type { RequestHandler } from "express";
import { normalizeSwapType } from "./helpers.js";
import { getLeaveData, getPlanningMatrixHistory, getSwapsData, getUsersData } from "./storage.js";

// Geeft alle in-app beslissingen (verlof, dienstruil) sinds de vorige
// matrix-import. Helpt de planner om Excel up-to-date te brengen voor de
// volgende upload, zodat goedgekeurde wijzigingen niet stilzwijgend
// overschreven worden.
export const wijzigingenSindsImport: RequestHandler = async (_req, res) => {
  try {
    const history = await getPlanningMatrixHistory();
    const lastImport = history.length > 0 ? history[0] : null;
    const sinceIso = lastImport?.createdAt || new Date(0).toISOString();

    const [leave, swaps, users] = await Promise.all([getLeaveData(), getSwapsData(), getUsersData()]);
    const userName = (id?: string | null) => {
      if (!id) return null;
      return users.find((u) => String(u.id) === String(id))?.name || `Onbekend (${id})`;
    };

    const approvedLeave = leave
      .filter((l) => l.status === "approved" && l.decidedAt && l.decidedAt > sinceIso)
      .map((l) => ({
        id: l.id,
        userId: l.userId,
        userName: userName(l.userId),
        startDate: l.startDate,
        endDate: l.endDate,
        type: l.type,
        decidedAt: l.decidedAt,
      }));

    const approvedSwaps = swaps
      .filter((s) => s.status === "approved" && s.decidedAt && s.decidedAt > sinceIso)
      .map((s) => ({
        id: s.id,
        requesterId: s.requesterId,
        requesterName: userName(s.requesterId),
        targetDriverId: s.targetDriverId,
        targetName: userName(s.targetDriverId),
        shiftId: s.shiftId,
        decidedAt: s.decidedAt,
        // Bij een overname verhuist enkel de dienst van de aanvrager; er staat
        // geen tegenprestatie tegenover die de planner ook moet inboeken.
        swapType: normalizeSwapType(s.swapType),
      }));

    res.json({
      lastImport: lastImport
        ? { createdAt: lastImport.createdAt, importedDays: lastImport.importedDays }
        : null,
      approvedLeave,
      approvedSwaps,
    });
  } catch (err: any) {
    console.error("Changes-since-import error:", err);
    console.error("Kon wijzigingen niet ophalen.", err);
    res.status(500).json({ error: "Kon wijzigingen niet ophalen." });
  }
};
