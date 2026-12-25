/** The line under Claude's model picker. It proves that "s" changes only this
 * session while Enter saves a default. Claude 2.1.327 reordered it. */
export const sessionPickerHint =
  /Enter to set as default.*\bs to use this session only\b.*\bEsc to (?:cancel|exit)\b|\bs to use this session only · [Ee]nter to save · [Ee]sc to cancel\b/;
