Feature: Render targets for a generated diagram
  As an engineer who sometimes wants quick text output and sometimes rich exploration
  I want the same diagram to open in the PlantUML preview or the interactive canvas
  So that I can pick the presentation without regenerating the underlying model

  Background:
    Given a workspace with an active language server
    And a class diagram has been requested for the class "OrderService"

  Scenario: Diagram opens in the PlantUML preview by default in phase 1
    When the diagram is rendered
    Then a PlantUML preview opens beside the editor
    And the preview shows the class diagram for "OrderService"

  Scenario: Copy PlantUML source to the clipboard
    Given the diagram is open in the PlantUML preview
    When I choose "Copy PlantUML Source"
    Then the clipboard contains valid PlantUML text for the diagram
    And the text is suitable for pasting into docs or pull requests

  # `lsp-uml.defaultRenderer` ships with card 23, now the canvas is a peer of
  # the preview rather than a scaffold. It steered `lsp-uml.generateClassDiagram`
  # only until card 28 gave the canvas a sequence view of its own
  # (decisions/14-canvas-sequence-layout.md); it now steers
  # `lsp-uml.generateSequenceDiagram` too. `lsp-uml.openInCanvas` still ignores
  # it, because the user has just named the target.
  @implemented
  Scenario: Default render target is a user setting
    Given the setting "lsp-uml.defaultRenderer" is "plantuml"
    When I generate any diagram
    Then it opens in the PlantUML preview

  @canvas @phase2 @implemented
  Scenario: Same diagram opens on the interactive canvas
    Given the setting "lsp-uml.defaultRenderer" is "canvas"
    When I generate the class diagram for "OrderService"
    Then an interactive canvas panel opens showing the same entities and relationships as the PlantUML rendering

  @canvas @phase2
  Scenario: Switching render target without re-harvesting
    Given the diagram is open in the PlantUML preview
    When I choose "Open in Canvas"
    Then the canvas renders the diagram from the already-harvested model
    And no new language server requests are made

  @canvas @phase2
  Scenario: PlantUML source remains available from the canvas
    Given the diagram is open on the canvas
    When I choose "Copy PlantUML Source"
    Then the clipboard contains the PlantUML text for the currently displayed diagram
