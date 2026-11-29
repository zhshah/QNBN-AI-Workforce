import { useState } from "react";
import { Lightbulb } from "lucide-react";

/**
 * Fills one of the Designer's AI boxes with a ready example, for a demo without typing: each press puts the next
 * example of the list in the box, whose text can still be edited before the AI runs.
 */
export default function ExampleButton({ examples, onPick, disabled = false }) {
  const [next, setNext] = useState(0);
  if (!examples?.length) return null;
  const example = examples[next % examples.length];
  const used = next > 0;
  const pick = () => {
    onPick(example.text);
    setNext((i) => i + 1);
  };
  return (
    <button type="button" className="dz-example" onClick={pick} disabled={disabled} title={`Fill in an example: ${example.label}`}>
      <Lightbulb size={14} aria-hidden="true" /> {used && examples.length > 1 ? "Another example" : "Use an example"}
    </button>
  );
}
