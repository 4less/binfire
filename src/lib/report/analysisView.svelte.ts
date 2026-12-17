/** Whether the Analyses page is shown instead of the report, and which analysis is selected in it. */
class AnalysisView {
  open = $state(false);
  selected = $state<string | null>(null);

  show(id: string) {
    this.selected = id;
    this.open = true;
  }
}

export const analysisView = new AnalysisView();
