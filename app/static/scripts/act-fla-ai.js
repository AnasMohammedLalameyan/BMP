/* FLA Return: the AI parts. They answer questions, look for lines the reading did not find, and word an e-mail. Nothing is saved
   until the person ticks it; a message is copied by hand. All of it is hidden when AI is off. */

import * as api from "./api.js";
import { enabled } from "./act-ai.js";
import { assistant } from "./act-placement-ai.js";

export { enabled };

export const render = (host, d) => assistant(host, { at: `/ai/fla/${d.return.id}`, kinds: "/ai/fla-messages", canWrite: d.can_write && !["Filed", "Not due"].includes(d.return.status), title: "Ask about this return",
  about: "Answers come from what is saved in this return, its checks, and the guidance behind the ? buttons. The names of investors and overseas companies are replaced before anything is sent to the AI service, and the contact person's details are not sent. Names in notes, or in the wording of a line read from a file, can be sent.",
  example: "e.g. What still has to be put right, and where did the reserves come from?",
  messageAbout: "Drafts an e-mail to the client, with the list of what is still missing, for you to check and copy. Nothing is sent from here.", rows: 18,
  after: "Check the list before you send it, and sign it. Replace {recipient_name} if it is still there." });

/** Lines for the inputs that have none. picks: {input: [line ids]} as they stand on the screen. */
export function findLines(returnId, kind, file, party, picks) {
  const f = new FormData();
  Object.entries({ kind, picks: JSON.stringify(picks), ...(party ? { party_id: party.id } : {}) }).forEach(([k, v]) => f.append(k, v));
  f.append("file", file);
  return api.upload(`/ai/fla/${returnId}/lines`, f);
}
export const said = (e) => (e.status === 0 || e.status === 503 ? "AI is unavailable right now. You can choose the lines by hand." : e.message);
