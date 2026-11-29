import { apiRequest } from "../../api.js";

/** Access management's time-bound role assignments (server/routes/access-assignments.js). */
export const accessApi = {
  /**
   * Extends, shortens, reschedules or ends an assignment: { expiresAt } | { hours } | { extendHours } | { endNow: true },
   * and { startsAt } while it hasn't started; { justification } says why. Answers the assignment as it is now.
   */
  updateAssignment: (id, change) => apiRequest(`/api/access/assignments/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(change) }),
};
