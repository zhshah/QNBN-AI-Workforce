import ValueSections from "../../value/ValueSections.jsx";

// Admin › AI value & ROI › the value ledger (server/mission-value.js "value.ledger"), in the order a finance team reads it.
const SECTIONS = [
  ["Whose numbers these are", ["source"], "Every value figure says whose figures it is worked out from."],
  ["People's time", ["staffRatePerHour", "minutesPerConversation", "minutesPerSelfCheckIn", "missionMinutes", "otherMissionMinutes", "hoursPerFullTimeRole"], "The time the agents' work returns to people, and what that time costs."],
  ["The AI and Azure running cost", ["aiCostPerCallMinute", "chatInPerMillion", "chatOutPerMillion", "embeddingsPerMillion", "tokensIn", "tokensOut", "platform", "qarPerUsd"], "Subtracted from the value created: the AI's usage and the platform it runs on."],
  ["Revenue, revenue protected and costs avoided", ["breakdownOneIn", "noShowOneIn", "lateCheckoutFee", "lateUntil18OneIn", "lateUntil18RatePct", "extrasOneIn", "partnerMarginPct", "agencyShiftPremium", "goodwillCost", "goodwill"], "The shares and prices the agents' revenue, the revenue they protect and the costs they avoid are counted at."],
  ["The building", ["warnings", "energy"], "What the AI's equipment warnings and energy changes are worth."],
  ["The full-scale projection", ["conversationsPerOccupiedRoom"]],
];

export default function ValueLedgerEditor(props) {
  return <ValueSections {...props} sections={SECTIONS} />;
}
