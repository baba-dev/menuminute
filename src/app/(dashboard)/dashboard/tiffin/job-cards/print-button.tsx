"use client";

export function PrintButton() {
  return (
    <button
      type="button"
      className="tiffin-btn tiffin-print-btn tiffin-noprint"
      onClick={() => window.print()}
    >
      Print this view
    </button>
  );
}
