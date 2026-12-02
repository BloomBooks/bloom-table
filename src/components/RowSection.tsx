import React from "react";
import { useTableApi } from "./TableApiContext";
import addRowAboveIcon from "./icons/row-add-before.svg";
import addRowBelowIcon from "./icons/row-add-after.svg";
import deleteRowIcon from "./icons/row-delete.svg";
import IconButton from "./IconButton";
import rowGrowIcon from "./icons/row-grow.svg";
import rowHugIcon from "./icons/row-hug.svg";
import RadioGroup, { RadioOption } from "./RadioGroup";
import { subTitleStyle } from "./sectionStyles";
import Section from "./Section";
import { clearPulse, pulseRow } from "../pulse-highlight";
import { fixedSizeFor, isFixedSize } from "../track-measure";
import { useClearPulseOnUnmount } from "./useClearPulseOnUnmount";

type Props = {
  table?: HTMLElement;
  currentCell?: HTMLElement | null;
  onInsertAbove: () => void;
  onInsertBelow: () => void;
  onDelete: () => void;
  /** True when there is no selected cell to act on. The buttons stay visible
   *  but must be genuinely inoperable, keyboard included. */
  disabled?: boolean;
};

// IconButton now comes from ./IconButton and defaults to 64x64.

export const RowSection: React.FC<Props> = ({
  table,
  currentCell,
  onInsertAbove,
  onInsertBelow,
  onDelete,
  disabled,
}) => {
  const api = useTableApi();
  useClearPulseOnUnmount(table);
  // Which row the Size radios read *and* write. While a row divider is being
  // dragged, data-ui-active-row-index names the row being resized, which may not
  // be the row the selected cell is in; both the display and the write have to
  // follow the same row or the radios would report one row and change another.
  const resolveRowIndex = (): number => {
    const activeAttr = table?.getAttribute("data-ui-active-row-index");
    const active = activeAttr ? parseInt(activeAttr, 10) : NaN;
    return Number.isFinite(active) ? active : api.getRowIndex(currentCell!);
  };
  // Determine current row height and map to radio value
  let selectedSize: "grow" | "hug" | "fixed" = "hug";
  let fixedLabel = "mm";
  try {
    if (table && currentCell) {
      const rowIndex = resolveRowIndex();
      const controller = new api.BloomTable(table);
      const raw = controller.getRowHeight(rowIndex) || "hug";
      const h = typeof raw === "string" ? raw.trim() : raw;
      if (h === "hug") selectedSize = "hug";
      else if (h === "fill") selectedSize = "grow";
      else if (isFixedSize(h)) {
        selectedSize = "fixed";
        const mmMatch = h.match(/^(\d+(?:\.\d+)?)mm$/i);
        fixedLabel = mmMatch ? `${mmMatch[1]}\nmm` : h;
      }
    }
  } catch {}

  const sizeOptions: RadioOption[] = [
    { id: "grow", icon: rowGrowIcon, label: "Grow" },
    { id: "hug", icon: rowHugIcon, label: "Hug" },
    { id: "fixed", label: fixedLabel, labelStyle: { fontSize: 12 } },
  ];

  const onChangeSize = (id: string) => {
    if (!table || !currentCell) return;
    const rowIndex = resolveRowIndex();
    const controller = new api.BloomTable(table);
    if (id === "grow") controller.setRowHeight(rowIndex, "fill");
    else if (id === "hug") controller.setRowHeight(rowIndex, "hug");
    else if (id === "fixed") {
      controller.setRowHeight(rowIndex, fixedSizeFor(table, "row", rowIndex));
    }
  };

  return (
    <Section
      label="Row"
      onMouseEnter={() => pulseRow(table, currentCell)}
      onMouseLeave={() => clearPulse(table)}
    >
      <div className={subTitleStyle}>Add / Remove</div>
      <div
        className="px-4 pb-1 flex items-center justify-between gap-3"
        // Ensure the menu doesn't steal focus on mousedown (consistent with other sections)
        onMouseDown={(e) => e.preventDefault()}
      >
        <div className="flex gap-3">
          <IconButton
            icon={addRowAboveIcon}
            alt="Insert Row Above"
            onClick={onInsertAbove}
            disabled={disabled}
          />
          <IconButton
            icon={addRowBelowIcon}
            alt="Insert Row Below"
            onClick={onInsertBelow}
            disabled={disabled}
          />
        </div>
        <IconButton icon={deleteRowIcon} alt="Delete Row" onClick={onDelete} disabled={disabled} />
      </div>{" "}
      <div className={subTitleStyle}>Size</div>
      <RadioGroup
        className="px-4"
        label="Row size"
        disabled={disabled}
        options={sizeOptions}
        value={selectedSize}
        onChange={onChangeSize}
      />
    </Section>
  );
};

export default RowSection;
