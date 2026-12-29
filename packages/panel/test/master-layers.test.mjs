/** Layer names stay distinct for masters with colliding or non-ASCII names. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadModules } from "./load.mjs";

const [{ layerNameOf, layersFor, layersToRead, withLayerNames }, { createBlankProject }] = await loadModules(
  "/src/lib/master-layers.ts",
  "/src/state/project-store.tsx"
);

function projectWith(masters) {
  const blank = createBlankProject();
  const [base] = blank.masters;
  return {
    ...blank,
    activeMasterId: masters[0].id,
    masters: masters.map((m) => ({ ...base, ...m })),
  };
}

describe("master layer names", () => {
  it("deduplicates masters whose ASCII names collide after stripping punctuation", () => {
    const project = projectWith([
      { id: "m1", name: "Semi Bold", illustratorLayerName: undefined },
      { id: "m2", name: "SemiBold", illustratorLayerName: undefined },
    ]);
    assert.equal(layerNameOf(project, "m1"), "Master_SemiBold");
    assert.equal(layerNameOf(project, "m2"), "Master_SemiBold_2");

    const named = withLayerNames(project);
    assert.deepEqual(
      named.masters.map((m) => m.illustratorLayerName),
      ["Master_SemiBold", "Master_SemiBold_2"]
    );
  });

  it("deduplicates masters with non-ASCII names", () => {
    const project = projectWith([
      { id: "cyr1", name: "Обычный", illustratorLayerName: undefined },
      { id: "cyr2", name: "Жирный", illustratorLayerName: undefined },
      { id: "cjk1", name: "常规", illustratorLayerName: undefined },
      { id: "ar1", name: "عربي", illustratorLayerName: undefined },
    ]);
    const named = withLayerNames(project);
    assert.deepEqual(
      named.masters.map((m) => m.illustratorLayerName),
      ["Master_Regular", "Master_Regular_2", "Master_Regular_3", "Master_Regular_4"]
    );
    assert.equal(layerNameOf(project, "cyr2"), "Master_Regular_2");
  });

  it("avoids colliding with an existing layer name on a later master", () => {
    const project = projectWith([
      { id: "first", name: "常规", illustratorLayerName: undefined },
      { id: "second", name: "Regular", illustratorLayerName: "Master_Regular" },
    ]);
    const named = withLayerNames(project);
    assert.deepEqual(
      named.masters.map((m) => m.illustratorLayerName),
      ["Master_Regular_2", "Master_Regular"]
    );
    assert.deepEqual(layersToRead(project), { layerName: "Master_Regular_2", otherLayers: ["Master_Regular"] });
    assert.deepEqual(layersFor(project, "first").masterLayers, ["Master_Regular_2", "Master_Regular"]);
  });

  it("parts masters that were saved with one layer, and leaves it to the one on the artboards", () => {
    const saved = [
      { id: "first", name: "Semi Bold", illustratorLayerName: "Master_SemiBold" },
      { id: "second", name: "SemiBold", illustratorLayerName: "Master_SemiBold" },
      { id: "third", name: "SemiBold 2", illustratorLayerName: "Master_SemiBold_2" },
    ];
    const names = (project) => withLayerNames(project).masters.map((m) => m.illustratorLayerName);
    assert.deepEqual(names(projectWith(saved)), ["Master_SemiBold", "Master_SemiBold_3", "Master_SemiBold_2"]);
    const project = { ...projectWith(saved), artboardMasterId: "second" };
    assert.deepEqual(names(project), ["Master_SemiBold_3", "Master_SemiBold", "Master_SemiBold_2"]);
    assert.deepEqual(names(withLayerNames(project)), names(project));
    assert.deepEqual(layersToRead(project), { layerName: "Master_SemiBold", otherLayers: ["Master_SemiBold_3", "Master_SemiBold_2"] });
  });
});
