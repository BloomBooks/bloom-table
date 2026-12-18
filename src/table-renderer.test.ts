import { describe, it, expect } from "vite-plus/test";
import { buildRenderModel, render } from "./table-renderer";

function makeTable(): HTMLElement {
  const table = document.createElement("div");
  table.className = "bloom-table";
  return table as HTMLElement;
}

function addCell(table: HTMLElement, spanX = 1, spanY = 1): HTMLElement {
  const cell = document.createElement("div");
  cell.className = "bloom-cell";
  if (spanX !== 1) cell.setAttribute("data-span-x", String(spanX));
  if (spanY !== 1) cell.setAttribute("data-span-y", String(spanY));
  table.appendChild(cell);
  return cell;
}

/**
 * The template rule expected for a fixed track: its floor's part of the space the
 * fixed tracks share, plus its part of what that space has beyond all their floors.
 */
function fixedTrack(
  size: string,
  available: string,
  floor: { px: number; total: number },
  above: { px: number; total: number },
): string {
  const parts: string[] = [];
  if (floor.px > 0)
    parts.push(`min(${available},${floor.total}px) * ${floor.px} / ${floor.total}`);
  if (above.px > 0)
    parts.push(`max(0px,${available} - ${floor.total}px) * ${above.px} / ${above.total}`);
  return `minmax(min(${size},calc(${parts.join(" + ")})),${size})`;
}

describe("table-renderer", () => {
  it("gives a top-level table the standard track minimums", () => {
    const table = makeTable();
    table.setAttribute("data-column-widths", "fill,fill");
    table.setAttribute("data-row-heights", "fill");
    addCell(table);
    addCell(table);
    const model = buildRenderModel(table);
    expect(model.templateColumns).toBe(
      "minmax(min(60px,calc(100% / 2)),1fr) minmax(min(60px,calc(100% / 2)),1fr)",
    );
    expect(model.templateRows).toBe("minmax(min(20px,calc(100% / 1)),1fr)");
  });

  it("gives a nested table zero track minimums so it can never outgrow its host cell", () => {
    // N fill tracks with a 60px floor need N*60px; once that exceeds the host
    // cell, the over-constrained absolute box shifts left and the first columns
    // vanish outside the cell (the cell clips with overflow:hidden).
    const host = document.createElement("div");
    host.className = "bloom-cell";
    host.setAttribute("data-content-type", "table");
    const table = makeTable();
    host.appendChild(table);
    table.setAttribute("data-column-widths", "fill,fill,fill");
    table.setAttribute("data-row-heights", "fill,fill");
    for (let i = 0; i < 6; i++) addCell(table);
    const model = buildRenderModel(table);
    expect(model.templateColumns).toBe("minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)");
    expect(model.templateRows).toBe("minmax(0,1fr) minmax(0,1fr)");
  });

  it("drops the column floor to a share of the table when 60px each will not fit", () => {
    // Two fill columns with a 60px floor need 120px. In a table narrower than
    // that the right-hand column would hang past the table's own right edge and
    // be clipped by whatever the table sits in, so the floor gives way instead.
    const table = makeTable();
    table.setAttribute("data-column-widths", "fill,fill");
    table.setAttribute("data-row-heights", "hug");
    addCell(table);
    addCell(table);
    const model = buildRenderModel(table);
    expect(model.templateColumns).toBe(
      "minmax(min(60px,calc(100% / 2)),1fr) minmax(min(60px,calc(100% / 2)),1fr)",
    );
  });

  it("scales pixel column widths in proportion when they no longer fit", () => {
    // 200px and 100px keep those widths in a table 300px or wider. In a narrower
    // one each keeps the 24px floor of a fixed column, and they share the rest in
    // proportion to what each has above it, 176 to 76.
    const table = makeTable();
    table.setAttribute("data-column-widths", "200px,100px");
    table.setAttribute("data-row-heights", "hug");
    addCell(table);
    addCell(table);
    const model = buildRenderModel(table);
    expect(model.templateColumns).toBe(
      fixedTrack("200px", "100%", { px: 24, total: 48 }, { px: 176, total: 252 }) +
        " " +
        fixedTrack("100px", "100%", { px: 24, total: 48 }, { px: 76, total: 252 }),
    );
  });

  it("keeps a floor for fill and hug columns, and gives the fixed columns what the floors leave", () => {
    // 100px and 30mm (113.386px) are fixed. The flexible columns keep a floor of
    // 60px (or a quarter of the table, one share for each of its four columns, if
    // that is less), and the fixed ones share what those floors leave: each keeps
    // its 24px floor and a part of the rest in proportion to what it has above it.
    const table = makeTable();
    table.setAttribute("data-column-widths", "fill,100px,hug,30mm");
    table.setAttribute("data-row-heights", "hug");
    for (let i = 0; i < 4; i++) addCell(table);
    const floor = "min(60px,calc(100% / 4))";
    const available = `(100% - 2 * ${floor})`;
    expect(buildRenderModel(table).templateColumns).toBe(
      `minmax(${floor},1fr) ` +
        fixedTrack("100px", available, { px: 24, total: 48 }, { px: 76, total: 165.386 }) +
        ` minmax(${floor},max-content) ` +
        fixedTrack("30mm", available, { px: 24, total: 48 }, { px: 89.386, total: 165.386 }),
    );
  });

  it("shares the table's height among fixed rows the way it shares its width among fixed columns", () => {
    // A drag stores a row height in mm. Two rows of 20mm and 10mm keep those
    // heights while they fit beside the fill row's 20px floor. In a shorter table
    // each keeps a 20px floor too, and they share the rest in proportion to what
    // each has above that floor.
    const table = makeTable();
    table.setAttribute("data-column-widths", "fill");
    table.setAttribute("data-row-heights", "20mm,10mm,fill");
    for (let i = 0; i < 3; i++) addCell(table);
    const floor = "min(20px,calc(100% / 3))";
    const available = `(100% - 1 * ${floor})`;
    expect(buildRenderModel(table).templateRows).toBe(
      fixedTrack("20mm", available, { px: 20, total: 40 }, { px: 55.591, total: 73.386 }) +
        " " +
        fixedTrack("10mm", available, { px: 20, total: 40 }, { px: 17.795, total: 73.386 }) +
        ` minmax(${floor},1fr)`,
    );
  });

  it("shares out only what the gaps between the tracks leave of the table", () => {
    // Two 300px rows with a 10px gap between them in a table 400px tall would be
    // 200 + 10 + 200 if the rows shared the whole table; they share 390px.
    const table = makeTable();
    table.setAttribute("data-column-widths", "fill,fill");
    table.setAttribute("data-row-heights", "300px,300px");
    table.setAttribute("data-gap-x", "4px");
    table.setAttribute("data-gap-y", "10px");
    for (let i = 0; i < 4; i++) addCell(table);
    const model = buildRenderModel(table);
    const row = fixedTrack(
      "300px",
      "(100% - 1 * 10px)",
      { px: 20, total: 40 },
      { px: 280, total: 560 },
    );
    expect(model.templateRows).toBe(`${row} ${row}`);
    expect(model.templateColumns).toBe(
      "minmax(min(60px,calc((100% - 1 * 4px) / 2)),1fr) minmax(min(60px,calc((100% - 1 * 4px) / 2)),1fr)",
    );
  });

  it("shares a nested table's cell out by the same rule, with no floors", () => {
    // The host cell owns the space and clips, so a nested table's fixed columns
    // shrink in proportion when they no longer fit the cell, rather than being
    // cut off; its "fill" columns take what is left, down to nothing.
    const host = document.createElement("div");
    host.className = "bloom-cell";
    const table = makeTable();
    host.appendChild(table);
    table.setAttribute("data-column-widths", "200px,100px,fill");
    table.setAttribute("data-row-heights", "hug");
    for (let i = 0; i < 3; i++) addCell(table);
    const model = buildRenderModel(table);
    expect(model.templateColumns).toBe(
      "minmax(min(200px,calc(100% * 200 / 300)),200px) " +
        "minmax(min(100px,calc(100% * 100 / 300)),100px) minmax(0,1fr)",
    );
    expect(model.templateRows).toBe("minmax(0,max-content)");
  });

  it("applies data-gap-x / data-gap-y as visual grid gaps", () => {
    const table = makeTable();
    table.setAttribute("data-column-widths", "50px,50px");
    table.setAttribute("data-row-heights", "50px,50px");
    table.setAttribute("data-gap-x", "12px");
    table.setAttribute("data-gap-y", "18px");
    for (let i = 0; i < 4; i++) addCell(table);
    render(table);
    expect(table.style.columnGap).toBe("12px");
    expect(table.style.rowGap).toBe("18px");
  });

  it("leaves grid gap to CSS (--gap) when no gap attributes are set", () => {
    const table = makeTable();
    table.setAttribute("data-column-widths", "50px,50px");
    table.setAttribute("data-row-heights", "50px");
    addCell(table);
    addCell(table);
    render(table);
    expect(table.style.columnGap).toBe("");
    expect(table.style.rowGap).toBe("");
  });

  it("applies per-cell padding from data-pad", () => {
    const table = makeTable();
    table.setAttribute("data-column-widths", "50px,50px");
    table.setAttribute("data-row-heights", "50px");
    const padded = addCell(table);
    padded.setAttribute("data-pad", "6px 16px");
    const plain = addCell(table);
    render(table);
    expect(padded.style.padding).toBe("6px 16px");
    expect(plain.style.padding).toBe("");
  });

  it("applies per-cell text alignment from data-align", () => {
    const table = makeTable();
    table.setAttribute("data-column-widths", "50px,50px,50px");
    table.setAttribute("data-row-heights", "50px");
    const left = addCell(table);
    left.setAttribute("data-align", "start");
    const center = addCell(table); // no attribute => default centering
    const right = addCell(table);
    right.setAttribute("data-align", "end");
    render(table);
    expect(left.style.justifyContent).toBe("flex-start");
    expect(left.style.textAlign).toBe("left");
    expect(center.style.justifyContent).toBe(""); // default, untouched
    expect(right.style.justifyContent).toBe("flex-end");
    expect(right.style.textAlign).toBe("right");
  });

  it("applies per-cell vertical alignment from data-valign", () => {
    const table = makeTable();
    table.setAttribute("data-column-widths", "50px,50px,50px");
    table.setAttribute("data-row-heights", "50px");
    const top = addCell(table);
    top.setAttribute("data-valign", "top");
    const middle = addCell(table); // no attribute => default centering
    const bottom = addCell(table);
    bottom.setAttribute("data-valign", "bottom");
    render(table);
    expect(top.style.alignItems).toBe("flex-start");
    expect(middle.style.alignItems).toBe(""); // default, untouched
    expect(bottom.style.alignItems).toBe("flex-end");

    // Removing the attribute clears the inline property again.
    top.removeAttribute("data-valign");
    render(table);
    expect(top.style.alignItems).toBe("");
  });

  it("applies per-cell corner radius from data-corners", () => {
    const table = makeTable();
    table.setAttribute("data-column-widths", "50px,50px");
    table.setAttribute("data-row-heights", "50px");
    const rounded = addCell(table);
    rounded.setAttribute("data-corners", JSON.stringify({ radius: 8 }));
    addCell(table);
    render(table);
    expect(rounded.style.borderTopLeftRadius).toBe("8px");
    expect(rounded.style.borderBottomRightRadius).toBe("8px");
  });

  it("nested table defaults to no outer perimeter; explicit perimeters are allowed", () => {
    // Parent table: 1 row x 2 cols; left cell will contain a nested table
    const parent = document.createElement("div");
    parent.className = "bloom-table";
    parent.setAttribute("data-column-widths", "200px,200px");
    parent.setAttribute("data-row-heights", "120px");

    // Give parent explicit perimeters so its cell borders are visible
    parent.setAttribute(
      "data-edges-h",
      JSON.stringify([
        [
          { weight: 1, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
        ],
        [
          { weight: 1, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
        ],
      ]),
    );
    parent.setAttribute(
      "data-edges-v",
      JSON.stringify([
        [
          { weight: 1, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
        ],
      ]),
    );

    const leftCell = document.createElement("div");
    leftCell.className = "bloom-cell";
    leftCell.dataset.contentType = "table";
    parent.appendChild(leftCell);

    const rightCell = document.createElement("div");
    rightCell.className = "bloom-cell";
    parent.appendChild(rightCell);

    // Scenario A: Build a nested table inside left cell WITHOUT explicit perimeters (interior-only arrays)
    const nestedA = document.createElement("div");
    nestedA.className = "bloom-table";
    nestedA.setAttribute("data-column-widths", "fill,fill");
    nestedA.setAttribute("data-row-heights", "fill,fill");
    // interior-only: H length = R-1 = 1, V length per row = C-1 = 1
    nestedA.setAttribute(
      "data-edges-h",
      JSON.stringify([
        [
          { weight: 1, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
        ],
      ]),
    );
    nestedA.setAttribute(
      "data-edges-v",
      JSON.stringify([
        [{ weight: 1, style: "solid", color: "#000" }],
        [{ weight: 1, style: "solid", color: "#000" }],
      ]),
    );
    // Add four cells to nested table A
    for (let i = 0; i < 4; i++) {
      const c = document.createElement("div");
      c.className = "bloom-cell";
      nestedA.appendChild(c);
    }
    leftCell.appendChild(nestedA);

    const nestedModelA = buildRenderModel(nestedA);
    // Expect that nested table perimeters are not painted by default (no edgeDefault fallback on nested)
    expect(nestedModelA.cellBorders[0].top).toBeNull();
    expect(nestedModelA.cellBorders[1].top).toBeNull();
    expect(nestedModelA.cellBorders[2].bottom).toBeNull();
    expect(nestedModelA.cellBorders[3].bottom).toBeNull();
    expect(nestedModelA.cellBorders[0].left).toBeNull();
    expect(nestedModelA.cellBorders[2].left).toBeNull();
    expect(nestedModelA.cellBorders[1].right).toBeNull();
    expect(nestedModelA.cellBorders[3].right).toBeNull();
    // Inner vertical edge between [0] and [1] should exist on at least one side
    {
      const innerTopRight = nestedModelA.cellBorders[0].right;
      const innerTopLeft = nestedModelA.cellBorders[1].left;
      expect(innerTopRight === null && innerTopLeft === null).toBe(false);
    }

    // Scenario B: A nested table WITH explicit perimeters in H and V arrays should honor those perimeters
    const nestedB = document.createElement("div");
    nestedB.className = "bloom-table";
    nestedB.setAttribute("data-column-widths", "fill,fill");
    nestedB.setAttribute("data-row-heights", "fill,fill");
    nestedB.setAttribute(
      "data-edges-h",
      JSON.stringify([
        // top perimeter row
        [
          { weight: 2, style: "solid", color: "#000" },
          { weight: 2, style: "solid", color: "#000" },
        ],
        // interior boundary row
        [
          { weight: 1, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
        ],
        // bottom perimeter row
        [
          { weight: 2, style: "solid", color: "#000" },
          { weight: 2, style: "solid", color: "#000" },
        ],
      ]),
    );
    nestedB.setAttribute(
      "data-edges-v",
      JSON.stringify([
        // first row: left perimeter, interior, right perimeter
        [
          { weight: 2, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
          { weight: 2, style: "solid", color: "#000" },
        ],
        // second row
        [
          { weight: 2, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
          { weight: 2, style: "solid", color: "#000" },
        ],
      ]),
    );
    // Add four cells to nested table B
    for (let i = 0; i < 4; i++) {
      const c = document.createElement("div");
      c.className = "bloom-cell";
      nestedB.appendChild(c);
    }
    leftCell.appendChild(nestedB);

    const nestedModelB = buildRenderModel(nestedB);
    // Expect explicit perimeters to be present on outer sides
    expect(nestedModelB.cellBorders[0].top).toEqual({
      weight: 2,
      style: "solid",
      color: "#000",
    });
    expect(nestedModelB.cellBorders[1].top).toEqual({
      weight: 2,
      style: "solid",
      color: "#000",
    });
    expect(nestedModelB.cellBorders[2].bottom).toEqual({
      weight: 2,
      style: "solid",
      color: "#000",
    });
    expect(nestedModelB.cellBorders[3].bottom).toEqual({
      weight: 2,
      style: "solid",
      color: "#000",
    });
    expect(nestedModelB.cellBorders[0].left).toEqual({
      weight: 2,
      style: "solid",
      color: "#000",
    });
    expect(nestedModelB.cellBorders[2].left).toEqual({
      weight: 2,
      style: "solid",
      color: "#000",
    });
    expect(nestedModelB.cellBorders[1].right).toEqual({
      weight: 2,
      style: "solid",
      color: "#000",
    });
    expect(nestedModelB.cellBorders[3].right).toEqual({
      weight: 2,
      style: "solid",
      color: "#000",
    });
  });
  it("sided edges with gap allow neighbors to differ", () => {
    const table = document.createElement("div");
    table.className = "bloom-table";
    table.setAttribute("data-column-widths", "100px,100px");
    table.setAttribute("data-row-heights", "30px");
    table.setAttribute("data-gap-x", "10px");
    const a = addCell(table); // left
    const b = addCell(table); // right
    document.body.appendChild(table);

    // Vertical boundary at c=0: west (A's right) vs east (B's left)
    table.setAttribute(
      "data-edges-v",
      JSON.stringify([
        [
          {
            west: { weight: 2, style: "solid", color: "red" },
            east: { weight: 1, style: "dashed", color: "blue" },
          },
        ],
      ]),
    );

    render(table);
    // With positive gap, both sides render independently
    expect((a.style as any).borderRightWidth).toBe("2px");
    expect((a.style as any).borderRightStyle).toBe("solid");
    expect((b.style as any).borderLeftWidth).toBe("1px");
    expect((b.style as any).borderLeftStyle).toBe("dashed");
  });

  it("zero gap resolves neighbors to a single stroke (heavier wins)", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    addCell(g);
    addCell(g);
    // gap-x omitted => zero
    g.setAttribute(
      "data-edges-v",
      JSON.stringify([
        [
          {
            west: { weight: 1, style: "solid", color: "#444" },
            east: { weight: 3, style: "dashed", color: "#888" },
          },
        ],
      ]),
    );
    const m = buildRenderModel(g);
    // Heavier east (3) should win and be assigned to b.left only
    expect(m.cellBorders[0].right).toBeNull();
    expect(m.cellBorders[1].left).toEqual({
      weight: 3,
      style: "dashed",
      color: "#888",
    });
  });
  it("zero-gap tie goes to the cell whose perpendicular sides are stroked", () => {
    // Alphabet-exercise shape: the left cell has no top/bottom borders (an
    // image column), the right cell has both. The shared edge between them
    // ties, and must be painted on the right cell's left border so its corner
    // radius curves into same-element borders instead of curling the lone
    // right border of the image cell into a floating bracket.
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    addCell(g);
    addCell(g);
    const solid = { weight: 1, style: "solid", color: "#000" };
    const none = { weight: 0, style: "none", color: "#000" };
    g.setAttribute(
      "data-edges-h",
      JSON.stringify([
        [none, solid],
        [none, solid],
      ]),
    );
    g.setAttribute("data-edges-v", JSON.stringify([[solid, solid, solid]]));
    const m = buildRenderModel(g);
    expect(m.cellBorders[0].right).toBeNull();
    expect(m.cellBorders[1].left).toEqual(solid);
  });

  it("zero-gap tie between equally-stroked cells still favors the left cell", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    addCell(g);
    addCell(g);
    const solid = { weight: 1, style: "solid", color: "#000" };
    g.setAttribute(
      "data-edges-h",
      JSON.stringify([
        [solid, solid],
        [solid, solid],
      ]),
    );
    g.setAttribute("data-edges-v", JSON.stringify([[solid, solid, solid]]));
    const m = buildRenderModel(g);
    expect(m.cellBorders[0].right).toEqual(solid);
    expect(m.cellBorders[1].left).toBeNull();
  });

  describe("corner radius makes both cells paint a shared edge", () => {
    const solid = { weight: 1, style: "solid", color: "#000" };

    function make2x2(): { table: HTMLElement; cells: HTMLElement[] } {
      const g = makeTable();
      g.setAttribute("data-column-widths", "100px,100px");
      g.setAttribute("data-row-heights", "30px,30px");
      const cells = [addCell(g), addCell(g), addCell(g), addCell(g)];
      return { table: g, cells };
    }

    it("gives each rounded bottom cell all four of its own borders", () => {
      const { table, cells } = make2x2();
      cells[2].setAttribute("data-corners", JSON.stringify({ radius: 8 }));
      cells[3].setAttribute("data-corners", JSON.stringify({ radius: 8 }));
      const m = buildRenderModel(table);
      // Both bottom cells form a complete rounded rectangle.
      expect(m.cellBorders[2]).toEqual({
        top: solid,
        right: solid,
        bottom: solid,
        left: solid,
      });
      expect(m.cellBorders[3]).toEqual({
        top: solid,
        right: solid,
        bottom: solid,
        left: solid,
      });
      // The square top cells keep the straight bottom border they had before
      // the radius was applied.
      expect(m.cellBorders[0].bottom).toEqual(solid);
      expect(m.cellBorders[1].bottom).toEqual(solid);
      // The vertical edge between the two rounded cells is painted by both,
      // because each needs its own curve.
      expect(m.cellBorders[2].right).toEqual(solid);
      expect(m.cellBorders[3].left).toEqual(solid);
      // The row with no radius keeps single ownership.
      expect(m.cellBorders[0].right).toEqual(solid);
      expect(m.cellBorders[1].left).toBeNull();
    });

    it("makes both cells of a rounded/square pair paint the shared edge", () => {
      const { table, cells } = make2x2();
      cells[1].setAttribute("data-corners", JSON.stringify({ radius: 6 }));
      const m = buildRenderModel(table);
      // r0c1 is rounded, so it paints a closed outline.
      expect(m.cellBorders[1]).toEqual({
        top: solid,
        right: solid,
        bottom: solid,
        left: solid,
      });
      // Its square neighbors keep their own facing sides.
      expect(m.cellBorders[0].right).toEqual(solid);
      expect(m.cellBorders[3].top).toEqual(solid);
      // A boundary away from the radius is unaffected.
      expect(m.cellBorders[0].bottom).toEqual(solid);
      expect(m.cellBorders[2].top).toBeNull();
    });

    it("paints nothing on a side the rounded cell explicitly declines", () => {
      const { table, cells } = make2x2();
      cells[3].setAttribute("data-corners", JSON.stringify({ radius: 8 }));
      const none = { weight: 0, style: "none", color: "#000" };
      // The boundary between r0c1 and r1c1: the rounded cell declines its top.
      table.setAttribute(
        "data-edges-h",
        JSON.stringify([
          [null, null],
          [null, { north: solid, south: none }],
          [null, null],
        ]),
      );
      const m = buildRenderModel(table);
      expect(m.cellBorders[3].top).toEqual(none);
      expect(m.cellBorders[1].bottom).toEqual(solid);
    });

    it("keeps single ownership when no cell is rounded", () => {
      const { table } = make2x2();
      const m = buildRenderModel(table);
      expect(m.cellBorders[0].bottom).toEqual(solid);
      expect(m.cellBorders[2].top).toBeNull();
      expect(m.cellBorders[0].right).toEqual(solid);
      expect(m.cellBorders[1].left).toBeNull();
    });
  });

  it("builds template strings from data attributes", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "hug,100px,fill");
    g.setAttribute("data-row-heights", "20px,hug");
    const m = buildRenderModel(g);
    const columnFloor = "min(60px,calc(100% / 3))";
    expect(m.templateColumns).toBe(
      `minmax(${columnFloor},max-content) ` +
        fixedTrack(
          "100px",
          `(100% - 2 * ${columnFloor})`,
          { px: 24, total: 24 },
          { px: 76, total: 76 },
        ) +
        ` minmax(${columnFloor},1fr)`,
    );
    // A 20px row is no bigger than a row's floor, so it has nothing above it.
    const rowFloor = "min(20px,calc(100% / 2))";
    expect(m.templateRows).toBe(
      fixedTrack("20px", `(100% - 1 * ${rowFloor})`, { px: 20, total: 20 }, { px: 0, total: 0 }) +
        ` minmax(${rowFloor},max-content)`,
    );
  });

  it("applies span css variables per cell", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px,30px");
    const a = addCell(g, 2, 1);
    const b = addCell(g, 1, 3); // y will clamp later by CSS usage; renderer just writes vars

    render(g);

    const column = fixedTrack("100px", "100%", { px: 24, total: 48 }, { px: 76, total: 152 });
    expect(g.style.gridTemplateColumns).toBe(`${column} ${column}`);
    const row = fixedTrack("30px", "100%", { px: 20, total: 40 }, { px: 10, total: 20 });
    expect(g.style.gridTemplateRows).toBe(`${row} ${row}`);
    expect(a.style.getPropertyValue("--span-x")).toBe("2");
    expect(a.style.getPropertyValue("--span-y")).toBe("1");
    expect(b.style.getPropertyValue("--span-x")).toBe("1");
    expect(b.style.getPropertyValue("--span-y")).toBe("3");
  });

  it("edge default fills when one side is missing", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    g.setAttribute(
      "data-border-default",
      JSON.stringify({ weight: 1, style: "solid", color: "#444" }),
    );
    addCell(g); // left
    addCell(g); // right
    // Only west specified; east missing
    g.setAttribute(
      "data-edges-v",
      JSON.stringify([[{ west: { weight: 0, style: "none", color: "#000" } }]]),
    );
    const m = buildRenderModel(g);
    // With zero gap, compare west (none) vs default -> winner is 'none', assigned to left.right
    expect(m.cellBorders[0].right).toEqual({
      weight: 0,
      style: "none",
      color: "#000",
    });
    expect(m.cellBorders[1].left).toBeNull();
  });

  it("a visible border beats an explicit 'none' in conflicts", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    addCell(g);
    addCell(g);
    // Edge definition for the boundary: west=none, east=4px solid. The left
    // cell withdrew its side; the right cell still wants a line, so the line
    // draws (CSS collapsed-border rule: 'none' yields to any real border).
    g.setAttribute(
      "data-edges-v",
      JSON.stringify([
        [
          {
            west: { weight: 0, style: "none", color: "#000" },
            east: { weight: 4, style: "solid", color: "blue" },
          },
        ],
      ]),
    );
    const m = buildRenderModel(g);
    expect(m.cellBorders[1].left).toEqual({
      weight: 4,
      style: "solid",
      color: "blue",
    });
    // The withdrawn side keeps its explicit 'none' (renders as nothing, but
    // tells the border UI this cell declined the side).
    expect(m.cellBorders[0].right).toEqual({
      weight: 0,
      style: "none",
      color: "#000",
    });
  });

  it("uses table inner borders when cells have none", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    addCell(g);
    addCell(g);
    // Neither side provided; fall back to edge default
    g.setAttribute(
      "data-border-default",
      JSON.stringify({ weight: 1, style: "solid", color: "#444" }),
    );
    g.setAttribute("data-edges-v", JSON.stringify([[{}]]));
    const m = buildRenderModel(g);
    expect(m.cellBorders[0].right).toEqual({
      weight: 1,
      style: "solid",
      color: "#444",
    });
    expect(m.cellBorders[1].left).toBeNull();
  });

  it("does not apply edge default across positive gaps (sides unspecified render nothing)", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    g.setAttribute("data-gap-x", "8px");
    g.setAttribute(
      "data-border-default",
      JSON.stringify({ weight: 2, style: "solid", color: "#333" }),
    );
    const a = addCell(g);
    const b = addCell(g);
    // No sides provided at the interior boundary
    g.setAttribute("data-edges-v", JSON.stringify([[{}]]));
    render(g);
    // With a gap, unspecified sides should inherit default independently
    expect((a.style as any).borderRightWidth).toBe("2px");
    expect((a.style as any).borderRightStyle).toBe("solid");
    expect((b.style as any).borderLeftWidth).toBe("2px");
    expect((b.style as any).borderLeftStyle).toBe("solid");
  });

  it("applies default to perimeters when unspecified", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    addCell(g);
    addCell(g);
    g.setAttribute(
      "data-border-default",
      JSON.stringify({ weight: 2, style: "solid", color: "#333" }),
    );
    // Provide only interior edge; omit perimeters in unified H/V
    g.setAttribute("data-edges-v", JSON.stringify([[{}]]));
    // No H array provided at all -> top/bottom perimeters unspecified
    const m = buildRenderModel(g);
    // Top and bottom perimeters should receive default now
    expect(m.cellBorders[0].top).toEqual({
      weight: 2,
      style: "solid",
      color: "#333",
    });
    expect(m.cellBorders[1].top).toEqual({
      weight: 2,
      style: "solid",
      color: "#333",
    });
    expect(m.cellBorders[0].bottom).toEqual({
      weight: 2,
      style: "solid",
      color: "#333",
    });
    expect(m.cellBorders[1].bottom).toEqual({
      weight: 2,
      style: "solid",
      color: "#333",
    });
  });

  it("null is unspecified (no force); style:none forces no stroke", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px");
    addCell(g);
    addCell(g);
    // Default that would draw a line
    g.setAttribute(
      "data-border-default",
      JSON.stringify({ weight: 1, style: "solid", color: "#000" }),
    );
    // Case 1: entire entry unspecified (zero gap) -> default applies
    g.setAttribute("data-edges-v", JSON.stringify([[{}]]));
    let m = buildRenderModel(g);
    expect(m.cellBorders[0].right).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    expect(m.cellBorders[1].left).toBeNull();

    // Case 2: explicit none on one side forces absence and suppresses default
    g.setAttribute(
      "data-edges-v",
      JSON.stringify([[{ west: { style: "none", weight: 0, color: "#000" } }]]),
    );
    m = buildRenderModel(g);
    expect(m.cellBorders[0].right).toEqual({
      weight: 0,
      style: "none",
      color: "#000",
    });
    expect(m.cellBorders[1].left).toBeNull();
  });

  it("perimeter via unified H/V applies directly to edge cells", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px,30px");
    addCell(g);
    addCell(g);
    addCell(g);
    addCell(g);
    // Top perimeter via H at r=0
    g.setAttribute(
      "data-edges-h",
      JSON.stringify([
        [
          { weight: 3, style: "double", color: "green" },
          { weight: 3, style: "double", color: "green" },
        ],
        [null, null],
        [null, null],
      ]),
    );

    const m = buildRenderModel(g);
    // top row cell top edges should be set
    expect(m.cellBorders[0].top).toEqual({
      weight: 3,
      style: "double",
      color: "green",
    });
    expect(m.cellBorders[1].top).toEqual({
      weight: 3,
      style: "double",
      color: "green",
    });
  });

  it("renders only external border when interior is none", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px,30px");
    // 2x2 cells
    addCell(g);
    addCell(g);
    addCell(g);
    addCell(g);
    // Perimeters solid black; interior boundaries none
    g.setAttribute(
      "data-edges-h",
      JSON.stringify([
        [
          { weight: 1, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
        ],
        [{ style: "none" }, { style: "none" }],
        [
          { weight: 1, style: "solid", color: "#000" },
          { weight: 1, style: "solid", color: "#000" },
        ],
      ]),
    );
    g.setAttribute(
      "data-edges-v",
      JSON.stringify([
        [
          { weight: 1, style: "solid", color: "#000" },
          { style: "none" },
          { weight: 1, style: "solid", color: "#000" },
        ],
        [
          { weight: 1, style: "solid", color: "#000" },
          { style: "none" },
          { weight: 1, style: "solid", color: "#000" },
        ],
      ]),
    );
    const m = buildRenderModel(g);
    // Top row perimeters
    expect(m.cellBorders[0].top).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    expect(m.cellBorders[1].top).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    // Bottom row perimeters
    expect(m.cellBorders[2].bottom).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    expect(m.cellBorders[3].bottom).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    // Left and right perimeters
    expect(m.cellBorders[0].left).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    expect(m.cellBorders[2].left).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    expect(m.cellBorders[1].right).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    expect(m.cellBorders[3].right).toEqual({
      weight: 1,
      style: "solid",
      color: "#000",
    });
    // Inner edges must not draw; with zero gap and both sides 'none', both
    // cells carry the explicit 'none' (the border UI reads each cell's own
    // declined claim), and neither renders a stroke.
    expect(m.cellBorders[0].right).toEqual({
      weight: 0,
      style: "none",
      color: "#000",
    });
    expect(m.cellBorders[1].left).toEqual({
      weight: 0,
      style: "none",
      color: "#000",
    });
    expect(m.cellBorders[0].bottom).toEqual({
      weight: 0,
      style: "none",
      color: "#000",
    });
    expect(m.cellBorders[2].top).toEqual({
      weight: 0,
      style: "none",
      color: "#000",
    });
  });

  // Borders are applied per-side; no outline usage.

  it("applies table corner radius to outermost cells", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px,30px");
    const a = addCell(g);
    const b = addCell(g);
    const c = addCell(g);
    const d = addCell(g);
    g.setAttribute("data-corners", JSON.stringify({ radius: 8 }));
    render(g);
    // top-left (a), top-right (b), bottom-left (c), bottom-right (d)
    expect((a.style as any).borderTopLeftRadius).toBe("8px");
    expect((b.style as any).borderTopRightRadius).toBe("8px");
    expect((c.style as any).borderBottomLeftRadius).toBe("8px");
    expect((d.style as any).borderBottomRightRadius).toBe("8px");
  });

  // No special behavior for nested tables in border-only mode.

  it("falls back to CSS var defaults when data-border-default is absent", () => {
    const g = makeTable();
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px,30px");
    // Simulate :root CSS variables in jsdom by setting them on the table
    g.style.setProperty("--edge-default-weight", "1");
    g.style.setProperty("--edge-default-style", "solid");
    g.style.setProperty("--edge-default-color", "#000");
    addCell(g);
    addCell(g);
    addCell(g);
    addCell(g);
    // No data-border-default and no explicit edges
    const m = buildRenderModel(g);
    // Expect 1px solid #000 from :root CSS vars on all perimeters (top row top, bottom row bottom, left col left, right col right)
    const def = { weight: 1, style: "solid", color: "#000" };
    expect(m.cellBorders[0].top).toEqual(def);
    expect(m.cellBorders[1].top).toEqual(def);
    expect(m.cellBorders[2].bottom).toEqual(def);
    expect(m.cellBorders[3].bottom).toEqual(def);
    expect(m.cellBorders[0].left).toEqual(def);
    expect(m.cellBorders[2].left).toEqual(def);
    expect(m.cellBorders[1].right).toEqual(def);
    expect(m.cellBorders[3].right).toEqual(def);
  });

  it("clamps 'double' style to at least 4px when rendering", () => {
    const g = makeTable();
    g.className = "bloom-table";
    g.setAttribute("data-column-widths", "100px,100px");
    g.setAttribute("data-row-heights", "30px,30px");
    // create 2x2
    const a = addCell(g);
    addCell(g);
    addCell(g);
    addCell(g);
    // Set top perimeter to double weight 1 and left perimeter to double weight 2
    g.setAttribute(
      "data-edges-h",
      JSON.stringify([
        [
          { weight: 1, style: "double", color: "#000" },
          { weight: 1, style: "double", color: "#000" },
        ],
        [null, null],
        [null, null],
      ]),
    );
    g.setAttribute(
      "data-edges-v",
      JSON.stringify([
        [{ weight: 2, style: "double", color: "#000" }, null, null],
        [{ weight: 2, style: "double", color: "#000" }, null, null],
      ]),
    );
    render(g);
    // Top-left cell should have top and left borders as double and clamped to 4px
    expect((a.style as any).borderTopStyle).toBe("double");
    expect((a.style as any).borderTopWidth).toBe("4px");
    expect((a.style as any).borderLeftStyle).toBe("double");
    expect((a.style as any).borderLeftWidth).toBe("4px");

    // If explicit weight is 0 with style double, it should remain none (not forced visible)
    const g2 = makeTable();
    g2.setAttribute("data-column-widths", "100px");
    g2.setAttribute("data-row-heights", "30px");
    const only = addCell(g2);
    g2.setAttribute(
      "data-edges-h",
      JSON.stringify([[{ weight: 0, style: "double", color: "#000" }], [null]]),
    );
    g2.setAttribute(
      "data-edges-v",
      JSON.stringify([
        [
          { weight: 0, style: "double", color: "#000" },
          { weight: 0, style: "double", color: "#000" },
        ],
      ]),
    );
    render(g2);
    expect((only.style as any).borderTopStyle).toBe("none");
    expect((only.style as any).borderTopWidth).toBe("0px");
    expect((only.style as any).borderLeftStyle).toBe("none");
    expect((only.style as any).borderLeftWidth).toBe("0px");
  });

  describe("merged cells", () => {
    function addSkip(table: HTMLElement): HTMLElement {
      const cell = addCell(table);
      cell.classList.add("bloom-skip");
      return cell;
    }

    it("routes the bottom perimeter of a vertically merged cell to the anchor", () => {
      const g = makeTable();
      g.setAttribute("data-column-widths", "100px,100px");
      g.setAttribute("data-row-heights", "30px,30px");
      const anchor = addCell(g, 1, 2); // (0,0), spans both rows
      addCell(g); // (0,1)
      const skip = addSkip(g); // (1,0), covered by the anchor
      addCell(g); // (1,1)
      const heavy = { weight: 3, style: "solid", color: "red" };
      g.setAttribute(
        "data-edges-h",
        JSON.stringify([
          [null, null], // top perimeter unspecified
          [null, null], // interior boundary unspecified
          [heavy, heavy], // bottom perimeter
        ]),
      );
      const m = buildRenderModel(g);
      // The anchor is the cell that paints at (1,0), so the bottom perimeter
      // stroke belongs to it, not to the display:none skip cell.
      expect(m.cellBorders[0].bottom).toEqual(heavy);
      expect(m.cellBorders[2].bottom).toBeNull();
      // And the boundary covered by the merge contributes nothing.
      expect(m.cellBorders[2].top).toBeNull();
      render(g);
      expect((anchor.style as any).borderBottomWidth).toBe("3px");
      expect((anchor.style as any).borderBottomColor).toBe("red");
      expect((skip.style as any).borderBottomStyle).toBe("none");
    });

    it("routes a horizontally merged cell's trailing edge to the anchor", () => {
      const g = makeTable();
      g.setAttribute("data-column-widths", "100px,100px,100px");
      g.setAttribute("data-row-heights", "30px");
      const anchor = addCell(g, 2, 1); // (0,0), spans columns 0-1
      addSkip(g); // (0,1), covered by the anchor
      addCell(g); // (0,2)
      const heavy = { weight: 3, style: "solid", color: "red" };
      g.setAttribute(
        "data-edges-v",
        JSON.stringify([[null, null, { west: heavy }, null]]),
      );
      const m = buildRenderModel(g);
      // The west side of the boundary at c=2 belongs to the anchor.
      expect(m.cellBorders[0].right).toEqual(heavy);
      expect(m.cellBorders[1].right).toBeNull();
      expect(m.cellBorders[2].left).toBeNull();
      render(g);
      expect((anchor.style as any).borderRightWidth).toBe("3px");
      expect((anchor.style as any).borderRightColor).toBe("red");
    });

    it("ignores an authored edge on a boundary interior to a merge; skip cells and perimeter stay clean", () => {
      // 2x2 grid; the top-left anchor spans both columns of row 0, so the
      // vertical boundary at c=1 in row 0 is interior to the merge.
      const g = makeTable();
      g.setAttribute("data-column-widths", "100px,100px");
      g.setAttribute("data-row-heights", "30px,30px");
      const anchor = addCell(g, 2, 1); // (0,0), spans columns 0-1
      const skip = addSkip(g); // (0,1), covered
      addCell(g); // (1,0)
      addCell(g); // (1,1)
      const def = { weight: 1, style: "solid", color: "#000" };
      g.setAttribute("data-border-default", JSON.stringify(def));
      const heavy = { weight: 3, style: "solid", color: "red" };
      g.setAttribute(
        "data-edges-v",
        JSON.stringify([
          [null, heavy, null], // heavy sits on the boundary the merge covers
          [null, null, null],
        ]),
      );
      const m = buildRenderModel(g);
      // The covered boundary contributes nothing: no side anywhere shows the
      // heavy spec.
      m.cellBorders.forEach((b) => {
        for (const side of [b.top, b.right, b.bottom, b.left]) {
          if (side) expect(side.weight).not.toBe(3);
        }
      });
      // The anchor's right side is the table's right perimeter (default), not
      // the authored interior spec.
      expect(m.cellBorders[0].right).toEqual(def);
      // Outer perimeter of the merged cell is intact.
      expect(m.cellBorders[0].top).toEqual(def);
      expect(m.cellBorders[0].left).toEqual(def);
      // The skip cell paints nothing.
      expect(m.cellBorders[1]).toEqual({ top: null, right: null, bottom: null, left: null });
      render(g);
      expect((anchor.style as any).borderRightWidth).toBe("1px");
      for (const side of ["Top", "Right", "Bottom", "Left"]) {
        expect((skip.style as any)[`border${side}Style`]).toBe("none");
        expect((skip.style as any)[`border${side}Width`]).toBe("0px");
      }
    });

    it("resolves a covered boundary against the spanning cell, not the skip placeholder", () => {
      // Column 0 is a vertical merge spanning both rows. The boundary at c=1
      // therefore meets the merge in two rows: the anchor's own row 0, and the
      // covered row 1 where the merge is represented by a skip cell. The
      // anchor's authored side wins its own row; a neighbor's authored side at
      // the covered row paints on the neighbor without disturbing what the
      // anchor's row already resolved.
      const g = makeTable();
      g.setAttribute("data-column-widths", "100px,100px");
      g.setAttribute("data-row-heights", "30px,30px");
      const anchor = addCell(g, 1, 2); // (0,0), spans both rows
      addCell(g); // (0,1)
      const skip = addSkip(g); // (1,0), covered
      const neighbor = addCell(g); // (1,1)
      const heavy = { weight: 3, style: "solid", color: "red" };
      const light = { weight: 1, style: "solid", color: "blue" };
      g.setAttribute(
        "data-edges-v",
        JSON.stringify([
          [null, { west: heavy }, null], // anchor's own row: anchor's side
          [null, { east: light }, null], // covered row: the neighbor's side
        ]),
      );
      const m = buildRenderModel(g);
      // Anchor's own row resolves the boundary to the anchor's heavy stroke.
      expect(m.cellBorders[0].right).toEqual(heavy);
      expect(m.cellBorders[1].left).toBeNull();
      // The covered row resolves against the spanning cell: the neighbor keeps
      // its own authored side, and the skip placeholder paints nothing.
      expect(m.cellBorders[3].left).toEqual(light);
      expect(m.cellBorders[2]).toEqual({ top: null, right: null, bottom: null, left: null });
      render(g);
      expect((anchor.style as any).borderRightWidth).toBe("3px");
      expect((neighbor.style as any).borderLeftWidth).toBe("1px");
      expect((neighbor.style as any).borderLeftColor).toBe("blue");
      expect((skip.style as any).borderRightStyle).toBe("none");
    });

    it("gives a merged cell no stroke on boundaries interior to the merge", () => {
      const g = makeTable();
      g.setAttribute("data-column-widths", "100px,100px");
      g.setAttribute("data-row-heights", "30px,30px");
      addCell(g, 2, 2); // one cell covering the whole 2x2 grid
      addSkip(g);
      addSkip(g);
      addSkip(g);
      g.setAttribute(
        "data-border-default",
        JSON.stringify({ weight: 1, style: "solid", color: "#000" }),
      );
      const m = buildRenderModel(g);
      // Only the perimeter paints; the covered interior boundaries do not.
      expect(m.cellBorders[0].top).toEqual({ weight: 1, style: "solid", color: "#000" });
      expect(m.cellBorders[0].bottom).toEqual({ weight: 1, style: "solid", color: "#000" });
      expect(m.cellBorders[0].left).toEqual({ weight: 1, style: "solid", color: "#000" });
      expect(m.cellBorders[0].right).toEqual({ weight: 1, style: "solid", color: "#000" });
      [1, 2, 3].forEach((i) => {
        expect(m.cellBorders[i].top).toBeNull();
        expect(m.cellBorders[i].right).toBeNull();
        expect(m.cellBorders[i].bottom).toBeNull();
        expect(m.cellBorders[i].left).toBeNull();
      });
    });
  });
});
// data-shrink-limit caps a Shrink ("hug") column beside an Expand ("fill") column
// (BL-17485). tests/e2e/shrink-limit.spec.ts checks the widths these rules give in
// a browser; these check which rule each table gets.
describe("data-shrink-limit", () => {
  const floor = "min(60px,calc(100% / 2))";

  function twoColumns(widths: string, limit?: string): HTMLElement {
    const table = makeTable();
    table.setAttribute("data-column-widths", widths);
    table.setAttribute("data-row-heights", "fill");
    if (limit) table.setAttribute("data-shrink-limit", limit);
    addCell(table);
    addCell(table);
    return table;
  }

  it("leaves a Shrink column its one-line width without the attribute, or with an unknown value", () => {
    for (const limit of [undefined, "content", "nonsense"]) {
      expect(buildRenderModel(twoColumns("fill,hug", limit)).templateColumns).toBe(
        `minmax(${floor},1fr) minmax(${floor},max-content)`,
      );
    }
  });

  it("caps a Shrink column at an even share of the space under even-share", () => {
    expect(buildRenderModel(twoColumns("fill,hug", "even-share")).templateColumns).toBe(
      `minmax(${floor},1fr) fit-content(calc(100% / 2))`,
    );
  });

  it("caps a Shrink column at half of each Expand column under half-share", () => {
    expect(buildRenderModel(twoColumns("fill,hug", "half-share")).templateColumns).toBe(
      `minmax(${floor},1fr) fit-content(calc(100% / 3))`,
    );
    const table = makeTable();
    table.setAttribute("data-column-widths", "fill,fill,hug");
    table.setAttribute("data-row-heights", "fill");
    table.setAttribute("data-shrink-limit", "half-share");
    expect(buildRenderModel(table).templateColumns).toBe(
      "minmax(min(60px,calc(100% / 3)),1fr) minmax(min(60px,calc(100% / 3)),1fr) fit-content(calc(100% / 5))",
    );
  });

  it("narrows a Shrink column to its longest word, above its floor, under longest-word", () => {
    expect(buildRenderModel(twoColumns("fill,hug", "longest-word")).templateColumns).toBe(
      `minmax(${floor},1fr) minmax(${floor},min-content)`,
    );
  });

  it("divides only what the gaps and the fixed columns leave", () => {
    const table = makeTable();
    table.setAttribute("data-column-widths", "40px,fill,hug");
    table.setAttribute("data-row-heights", "fill");
    table.setAttribute("data-gap-x", "4px");
    table.setAttribute("data-shrink-limit", "even-share");
    const columns = buildRenderModel(table).templateColumns.split(" fit-content(");
    expect(columns[1]).toBe("calc(max(0px,(100% - 2 * 4px) - 40px) / 2))");
  });

  it("changes nothing in a table with no Expand column", () => {
    for (const limit of ["even-share", "half-share", "longest-word"]) {
      const table = twoColumns("hug,hug", limit);
      expect(buildRenderModel(table).templateColumns).toBe(
        `minmax(${floor},max-content) minmax(${floor},max-content)`,
      );
    }
  });

  it("leaves rows alone", () => {
    const table = twoColumns("fill,hug", "even-share");
    table.setAttribute("data-row-heights", "fill,hug");
    addCell(table);
    addCell(table);
    expect(buildRenderModel(table).templateRows).toBe(
      "minmax(min(20px,calc(100% / 2)),1fr) minmax(min(20px,calc(100% / 2)),max-content)",
    );
  });
});
