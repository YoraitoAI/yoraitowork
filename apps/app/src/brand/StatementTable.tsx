import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { formatAmount, type StatementCell, type StatementData } from "@/finance/statement-shape";

export type StatementTableProps = {
  statement: StatementData;
  /**
   * Cells YoraitoWork changed, as "row:column" (both zero-based, column 0 is the
   * first value column). A changed cell carries a small corner mark.
   */
  changed?: ReadonlyArray<string>;
  /** Cell to outline as the current selection, as "row:column". */
  selected?: string;
  /** Show at most this many rows; the rest are summarised by a count. */
  maxRows?: number;
  className?: string;
};

const cellKey = (row: number, column: number) => `${row}:${column}`;

function cellText(value: StatementCell | undefined): string {
  if (value === null || value === undefined) return "";
  return typeof value === "number" ? formatAmount(value) : value;
}

/**
 * A financial statement as a flat, hairline-ruled table: label on the left,
 * right-aligned tabular amounts, subtotal and total rules. Works for any
 * statement shape (trial balance, P&L, balance sheet, a comparison with
 * several columns): it reads only the columns and rows it is given.
 */
export function StatementTable({ statement, changed = [], selected, maxRows, className }: StatementTableProps) {
  const changedSet = new Set(changed);
  const shown = maxRows !== undefined && statement.rows.length > maxRows ? statement.rows.slice(0, maxRows) : statement.rows;
  const hidden = statement.rows.length - shown.length;
  const template: CSSProperties = {
    gridTemplateColumns: `minmax(0, 1fr) repeat(${statement.columns.length}, minmax(6.5rem, 8.5rem))`,
  };

  return (
    <div className={cn("yp-stmt", className)} data-testid="statement-table">
      <div className="yp-stmt-head">
        <p className="yp-stmt-title">{statement.title}</p>
        {statement.subtitle ? <p className="yp-stmt-subtitle">{statement.subtitle}</p> : null}
      </div>
      <div className="yp-stmt-scroll">
        <div role="table" aria-label={statement.title} className="yp-stmt-grid">
          <div role="row" className="yp-stmt-row yp-stmt-colhead" style={template}>
            <span role="columnheader" className="yp-stmt-label" />
            {statement.columns.map((column, index) => (
              <span key={`${column}-${index}`} role="columnheader" className="yp-stmt-num">{column}</span>
            ))}
          </div>
          {shown.map((row, rowIndex) => (
            <div
              key={rowIndex}
              role="row"
              className="yp-stmt-row"
              data-style={row.style}
              style={template}
            >
              <span role="rowheader" className="yp-stmt-label" style={{ paddingLeft: `${0.75 + row.indent * 0.875}rem` }}>
                {row.label}
              </span>
              {statement.columns.map((_, columnIndex) => {
                const key = cellKey(rowIndex, columnIndex);
                const isChanged = changedSet.has(key);
                return (
                  <span
                    key={key}
                    role="cell"
                    className={cn("yp-stmt-num", isChanged && "yp-stmt-changed", selected === key && "yp-stmt-selected")}
                    data-changed={isChanged ? "true" : undefined}
                    data-negative={typeof row.values[columnIndex] === "number" && (row.values[columnIndex] as number) < 0 ? "true" : undefined}
                  >
                    {cellText(row.values[columnIndex])}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {hidden > 0 ? <p className="yp-stmt-more">{hidden} more {hidden === 1 ? "row" : "rows"}</p> : null}
      {statement.notes ? <p className="yp-stmt-notes">{statement.notes}</p> : null}
    </div>
  );
}
