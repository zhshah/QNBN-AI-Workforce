import { SlidersHorizontal } from "lucide-react";
import { useSettingsState } from "../shell/settingsStore.js";
import { inputsOfGroup, REFERENCE_SOURCE } from "./valueLedger.js";
import "./value.css";

/**
 * Whose figures a value is worked out from, in one line: the product's reference figures, or the organisation's own
 * (Admin › AI value & ROI). `inputs` is what the ledger worked its figures out with; without it, the settings group's.
 */
export default function ValueSource({ inputs = null, group = "value.ledger", className = "" }) {
  const { groups } = useSettingsState();
  const info = inputs ?? inputsOfGroup(groups?.[group]);
  if (!info?.note) return null;
  const title = info.reference ? "The product's reference rates, times and costs: a Global Administrator enters the organisation's own in Admin › AI value & ROI, and every figure follows at once" : `Worked out from ${info.source && info.source !== REFERENCE_SOURCE ? info.source : "the organisation's own figures"}, set in Admin › AI value & ROI`;
  return (
    <small className={`vb-source ${info.reference ? "is-reference" : "is-own"}${className ? ` ${className}` : ""}`} title={title}>
      <SlidersHorizontal size={11} aria-hidden="true" />
      <span>{info.note}</span>
    </small>
  );
}
