// Instructions are stored as ONE text value, one step per line, "CCP:" marking a critical
// control point (this is what the recipe card already reads). Steps are stored WITHOUT
// numbers because the recipe page and card number them; numbers typed by older recipes are removed on load. These helpers convert
// between that text and an editable list of steps, without changing the stored format.
const CCP_RE = /^\s*(?:\d+[.)]\s*)?CCP\s*:\s*/i;
const NUM_RE = /^\s*\d+[.)]\s*/;

export function parseSteps(text) {
  return String(text ?? '').split('\n').filter((l) => l.trim()).map((line) => {
    const noNum = line.replace(NUM_RE, '');
    const prefixed = CCP_RE.test(line);
    // The recipe card bolds any line that contains the word CCP, so treat those as CCP steps too.
    return { text: prefixed ? line.replace(CCP_RE, '').trim() : noNum.trim(), ccp: /\bCCP\b/i.test(line) };
  });
}

export function stepsToText(steps) {
  return steps
    .filter((s) => s.text.trim())
    .map((s) => `${s.ccp && !/\bCCP\b/i.test(s.text) ? 'CCP: ' : ''}${s.text.trim().replace(/\s*\n\s*/g, ' ')}`)
    .join('\n');
}
