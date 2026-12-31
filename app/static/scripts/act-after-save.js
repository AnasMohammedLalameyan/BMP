/* Says that an activity was created or edited, so that the popup "Update company records" opens (act-record-updates.js listens).
   A module of its own: the api modules of the activities use it while they are still loading. */

export const announce = (type, id) => window.dispatchEvent(new CustomEvent("bmp:activity-saved", { detail: { type, id: Number(id) } }));

/** The same call, which announces the save once it has succeeded. idOf(result, first argument) names the activity. */
export const saved = (type, call, idOf) => async (...args) => {
  const out = await call(...args);
  const id = idOf ? idOf(out, args) : args[0];
  if (id) announce(type, id);
  return out;
};
