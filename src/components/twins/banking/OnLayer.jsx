import { useLayoutEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";

/**
 * Puts everything inside on render layer `layer` (the camera and the pointer see it; the floor's reflection and the
 * shadow map do not): the X-ray modules, the labels and other small things that would only cost draw calls twice.
 */
export default function OnLayer({ layer = 1, children }) {
  const ref = useRef();
  const frames = useRef(0);
  const apply = () => ref.current?.traverse((o) => o.layers.set(layer));
  useLayoutEffect(apply);
  useFrame(() => {
    frames.current += 1;
    if (frames.current % 30 === 0) apply();
  });
  return <group ref={ref}>{children}</group>;
}
