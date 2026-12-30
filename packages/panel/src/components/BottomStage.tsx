import React, { useEffect, useState } from "react";
import { useStageMode } from "../lib/stage-mode";
import { HintingStage } from "./HintingStage";
import { KerningStage } from "./KerningStage";

/**
 * Kerning and hinting on the same letters. Both stay while the other one is
 * shown, with the text, the pair, the letter, the zoom and the size that they had.
 */
export function BottomStage(props: React.ComponentProps<typeof KerningStage>) {
  const mode = useStageMode();
  const [hasHinting, setHasHinting] = useState(mode === "hinting");
  useEffect(() => {
    if (mode === "hinting") setHasHinting(true);
  }, [mode]);
  const { sequence, activePairIndex, onDetach, onClose } = props;
  return (
    <>
      <div className="ai-stage-layer" hidden={mode !== "kerning"}>
        <KerningStage {...props} />
      </div>
      {(hasHinting || mode === "hinting") && (
        <div className="ai-stage-layer" hidden={mode !== "hinting"}>
          <HintingStage sequence={sequence} glyphName={sequence[Math.min(activePairIndex, sequence.length - 1)] ?? ""} onDetach={onDetach} onClose={onClose} />
        </div>
      )}
    </>
  );
}
