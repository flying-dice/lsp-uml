Feature: Export a generated diagram
  As an engineer sharing architecture with my team
  I want to export a diagram as an image or portable text
  So that it can live in docs, wikis, and pull requests outside my editor

  Background:
    Given a workspace with an active language server
    And a class diagram for "OrderService" is open

  Scenario: Export as SVG
    When I choose "Export Diagram" and select the "SVG" format
    Then I am asked where to save the file
    And an SVG file of the rendered diagram is written to the chosen location

  Scenario: Export as PNG
    When I choose "Export Diagram" and select the "PNG" format
    Then a PNG image of the rendered diagram is written to the chosen location

  Scenario: Save the PlantUML source alongside the code
    When I choose "Save as .puml"
    Then a file "order-service.puml" is proposed next to "src/orders/order-service.ts"
    And the saved file contains the diagram's PlantUML source
    And regenerating the diagram later can overwrite it only after confirmation

  Scenario: Exported output matches the rendered diagram
    Given the diagram carries a degradation notice about missing type hierarchy
    When I export the diagram in any format
    Then the export reflects exactly the entities and edges currently rendered
    And the degradation notice is included so the export is not mistaken for a complete picture

  @canvas @phase2
  Scenario: Export from the interactive canvas
    Given the diagram is open on the interactive canvas with my custom node positions
    When I choose "Export Diagram" and select the "SVG" format
    Then the exported image preserves the canvas layout as displayed

  @proposed
  Scenario: Copy Mermaid source
    When I choose "Copy Mermaid Source"
    Then the clipboard contains a Mermaid class-diagram rendering of the same model
    # Mermaid emission is under research (boards/project-backlog/15) — fidelity limits unknown
