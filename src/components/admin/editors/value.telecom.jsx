import ValueSections from "../../value/ValueSections.jsx";

// Admin › AI value & ROI › the CEO's value rules (server/noc/executive-workforce.js "value.telecom").
const SECTIONS = [
  ["Whose numbers these are", ["source"], "The CEO's page says whose figures its rules count with."],
  ["What the time costs", ["staffRatePerMinute"]],
  ["The time each piece of work takes people", ["majorMinutes", "clientMinutes", "faultMinutes", "orderReadyMinutes", "orderBuildMinutes", "claimMinutes", "assuranceMinutes", "lateMinutes"], "Counted as hours returned for each piece of work the AI workforce did."],
  ["Service credits avoided", ["creditPerServiceDown", "firstCreditBandPct"]],
];

export default function TelecomValueEditor(props) {
  return <ValueSections {...props} sections={SECTIONS} />;
}
