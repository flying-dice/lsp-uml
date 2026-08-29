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

  # Proposed until the canvas is a peer of the preview rather than a scaffold
  # (boards/project-backlog/09 → 10). There is no `lsp-uml.defaultRenderer`
  # setting today: `lsp-uml.generateClassDiagram` always opens the PlantUML
  # preview, and `lsp-uml.openInCanvas` always opens the canvas. Letting a user
  # set `canvas` while it is still a placeholder renderer would make the default
  # gesture worse. See docs/11-canvas-architecture.md.
  @proposed
  Scenario: Default render target is a user setting
    Given the setting "lsp-uml.defaultRenderer" is "plantuml"
    When I generate any diagram
    Then it opens in the PlantUML preview

  @canvas @phase2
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
