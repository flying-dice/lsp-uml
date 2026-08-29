Feature: Generate a class diagram from a symbol
  As an engineer exploring an unfamiliar codebase
  I want to right-click a class or interface and render a class diagram of it
  So that I can see its members and type relationships without maintaining diagrams by hand

  Background:
    Given a workspace with an active language server
    And the file "src/orders/order-service.ts" contains the class "OrderService"
    And "OrderService" implements the interface "PaymentCapable" and extends the class "BaseService"

  Scenario: Class diagram for a single class from the editor context menu
    When I right-click the class "OrderService" in the editor
    And I choose "lsp-uml: Class Diagram"
    Then a class diagram is rendered containing "OrderService"
    And the diagram shows the members of "OrderService" as reported by document symbols
    And an inheritance edge connects "OrderService" to "BaseService"
    And an implementation edge connects "OrderService" to "PaymentCapable"

  Scenario: Members reflect what the language server reports
    When I generate a class diagram for "OrderService"
    Then each method, property, and field of "OrderService" appears as a member
    And member visibility markers are shown when the language server reports them

  Scenario: Class diagram from the outline view
    When I right-click the interface "PaymentCapable" in the outline view
    And I choose "lsp-uml: Class Diagram"
    Then a class diagram is rendered centered on "PaymentCapable"
    And types implementing "PaymentCapable" appear with implementation edges

  Scenario Outline: Diagram scope variants
    When I request a class diagram with scope "<scope>" from <origin>
    Then the diagram contains <expected entities>
    And relationships among the included entities are drawn

    Examples:
      | scope         | origin                                      | expected entities                                  |
      | single symbol | right-clicking "OrderService" in the editor | only "OrderService" and its directly related types |
      | whole file    | right-clicking the editor with no selection | every class, interface, and enum in the file       |
      | selection     | right-clicking a multi-class text selection | only the entities within the selection             |
      | workspace     | right-clicking the folder "src/orders"      | the entities of every file under "src/orders"      |

  Scenario Outline: Language-agnostic harvesting
    Given a <language> project with an active <language> language server
    When I right-click the class "<class>" in the editor and choose "lsp-uml: Class Diagram"
    Then a class diagram is rendered with the same UML notation regardless of language

    Examples:
      | language   | class          |
      | TypeScript | OrderService   |
      | Python     | OrderRepository|
      | Java       | InvoiceFactory |
