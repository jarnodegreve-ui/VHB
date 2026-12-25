import { getUsersData } from "../storage.js";

// Ontvangers van systeemmails (foutendigest, back-ups): ALERT_EMAIL wint;
// anders alle actieve admins mét e-mailadres die zich niet hebben afgemeld
// (users.wantssystemmail, beheerbaar in Gebruikersbeheer).
const systemMailRecipients = async (): Promise<string[]> => {
  const explicit = (process.env.ALERT_EMAIL || "").split(",").map((e) => e.trim()).filter(Boolean);
  if (explicit.length > 0) return explicit;
  return (await getUsersData())
    .filter((u) => u.role === "admin" && u.isActive !== false && u.email && u.wantsSystemMail !== false)
    .map((u) => u.email as string);
};

export { systemMailRecipients };
