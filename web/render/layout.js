// Page geometry shared by the HTML templates, the preview and the PDF stamper.
// All values in PDF points (1pt = 1/72 in).
const MM = 72 / 25.4;

const PAGE = {
  portrait: { w: 595.28, h: 841.89 },
  landscape: { w: 841.89, h: 595.28 },
};

const MARGINS = {
  sssp: { top: 34 * MM, bottom: 20 * MM, left: 20 * MM, right: 20 * MM },
  jsa: { top: 25 * MM, bottom: 16 * MM, left: 12 * MM, right: 12 * MM },
};

const ORANGE = '#f58220';

export { MM, PAGE, MARGINS, ORANGE };
