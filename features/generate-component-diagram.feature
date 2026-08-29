Feature: Generate a component diagram from a folder or module
  As an engineer assessing the shape of a codebase
  I want to right-click a folder, module, or package and render a component diagram
  So that I can see the modules and the dependencies between them at a glance

  Background:
    Given a workspace with an active language server
    And the workspace contains the folders "src/orders", "src/inventory", and "src/payments"
    And symbols in "src/orders" reference symbols in "src/inventory" and "src/payments"

  Scenario: Component diagram from the explorer
    When I right-click the folder "src/orders" in the explorer
    And I choose "lsp-uml: Component Diagram"
    Then a component diagram is rendered with "orders" as a component
    And components appear for the modules that "orders" depends on
    And dependency edges point from "orders" to "inventory" and "payments"

  Scenario: Dependencies derived from references and imports
    When I generate a component diagram for the workspace
    Then an edge between two components exists only when the language server reports references or imports between their symbols
    And each edge reflects the direction of the dependency

  Scenario: Component diagram from the editor
    Given the file "src/inventory/stock.ts" is open
    When I right-click in the editor and choose "lsp-uml: Component Diagram"
    Then a component diagram centered on the module containing the current file is rendered

  Scenario: Nested packages are grouped
    Given "src/orders" contains the subfolders "domain" and "api"
    When I generate a component diagram for "src/orders"
    Then "domain" and "api" are rendered as components nested inside the "orders" package
    And dependencies between the subfolders are drawn

  Scenario Outline: Module notion per language
    Given a <language> workspace with an active language server
    When I right-click <unit> in the explorer and choose "lsp-uml: Component Diagram"
    Then a component diagram of that <granularity> and its dependencies is rendered

    Examples:
      | language   | unit                          | granularity |
      | TypeScript | the folder "src/orders"       | folder      |
      | Python     | the package "shop/orders"     | package     |
      | Java       | the package "com.shop.orders" | package     |
