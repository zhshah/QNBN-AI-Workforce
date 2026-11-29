import { Calculator, Info } from "lucide-react";
import { inputsOfGroup, qar, qarYear, useValueLedger, yearBasis } from "../../value/valueLedger.js";
import "../../value/value.css";

/**
 * Admin › AI value & ROI, above its groups: what the value model drives, whose figures each group of this edition holds
 * now, and the value ledger's headline as every screen shows it with the figures saved (it follows each save).
 */
export default function ValueModelPanel({ groups }) {
  const { data } = useValueLedger();
  const here = groups.filter((g) => g.applies !== false);
  return (
    <section className="vm-panel" aria-label="What the value model drives">
      <p className="adm-note">
        <Info size={14} aria-hidden="true" /> Every “value created” figure is worked out from these rates, times and costs: AI value today, the year, Agent operations, the business case and each “How it is calculated”. The defaults are the product's reference figures. Enter the organisation's own and say whose they are: every figure and explanation follows at once, in every console, and each change is in the audit trail.
      </p>
      {here.length > 0 && (
        <ul className="vm-status">
          {here.map((g) => {
            const inputs = inputsOfGroup(g);
            return (
              <li key={g.id} className={inputs.reference ? "is-reference" : "is-own"}>
                <b>{g.title}</b>
                <span>{inputs.reference ? "The product's reference figures" : `${inputs.changed.length} changed from the reference figures · ${inputs.source}`}</span>
              </li>
            );
          })}
        </ul>
      )}
      {data && (
        <p className="vm-now">
          <Calculator size={13} aria-hidden="true" /> With the figures saved now, the value ledger shows <b>{qarYear(data.runRate.perYear)}</b> a year ({yearBasis(data)}) and <b>{qar(data.today.total)}</b> today.
        </p>
      )}
    </section>
  );
}
