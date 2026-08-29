Feature: Diagram type picker scoped to the symbol kind
  As an engineer generating diagrams from the context menu
  I want the "lsp-uml" menu to offer only the diagram types that make sense for what I clicked
  So that I am never led into generating an empty or meaningless diagram

  Background:
    Given a workspace with an active language server

  Scenario: Picker lists valid diagram types for a class
    When I right-click the class "OrderService" in the editor
    And I open the "lsp-uml: Generate Diagram" entry
    Then a picker lists the diagram types valid for a class
    And "Class Diagram" is among the offered types

  Scenario: Choosing a type from the picker renders that diagram
    Given the picker is open for the class "OrderService"
    When I choose "Class Diagram"
    Then a class diagram for "OrderService" is rendered

  Scenario Outline: Offered types depend on the symbol kind
    When I right-click <symbol> and open the "lsp-uml: Generate Diagram" entry
    Then the picker offers <offered>
    And it does not offer <not offered>

    Examples:
      | symbol                                 | offered                            | not offered      |
      | the class "OrderService"               | Class Diagram                      | Component Diagram|
      | the method "placeOrder"                | Sequence Diagram                   | Class Diagram    |
      | the enum "OrderStatus"                 | Class Diagram                      | Sequence Diagram |
      | the folder "src/orders" in the explorer| Component Diagram, Class Diagram   | Sequence Diagram |

  Scenario: Invalid types are visible but disabled with a reason
    When I right-click the enum "OrderStatus" and open the picker
    Then "Sequence Diagram" appears disabled
    And its entry explains that sequence diagrams require a callable symbol

  Scenario: Types the active server cannot feed are disabled with a reason
    Given the active language server does not support call hierarchy
    When I right-click the method "placeOrder" and open the picker
    Then "Sequence Diagram" appears disabled
    And its entry explains that the active language server does not provide call hierarchy

  @proposed
  Scenario: Remembering the last-used diagram type per symbol kind
    Given I previously generated a "Class Diagram" for a class symbol
    When I right-click another class and open the picker
    Then "Class Diagram" is preselected as the default choice
