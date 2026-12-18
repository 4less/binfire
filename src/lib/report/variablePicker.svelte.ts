/** The window in which metadata variables are selected into a variable filter. */
class VariablePicker {
  open = $state(false);
  /** Filter to change; null makes a new one. */
  filterId = $state<string | null>(null);
  /** Analysis that gets the filter when it is saved, if any. */
  analysisId = $state<string | null>(null);

  show(target: { filterId?: string | null; analysisId?: string | null } = {}) {
    this.filterId = target.filterId ?? null;
    this.analysisId = target.analysisId ?? null;
    this.open = true;
  }
}

export const variablePicker = new VariablePicker();
