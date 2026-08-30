Feature: Generate a sequence diagram from call hierarchy
  As an engineer tracing how an operation flows through the code
  I want to right-click a method or function and render a sequence diagram of its outgoing calls
  So that I can follow the runtime collaboration without stepping through a debugger

  Background:
    Given a workspace with an active language server that supports call hierarchy
    And the class "OrderService" has a method "placeOrder" that calls "InventoryService.reserve", "PaymentGateway.charge", and "OrderRepository.save"

  @implemented
  Scenario: Sequence diagram for a method
    When I right-click the method "placeOrder" in the editor
    And I choose "lsp-uml: Sequence Diagram"
    Then a sequence diagram is rendered with "OrderService" as the originating participant
    And outgoing call messages appear to "InventoryService", "PaymentGateway", and "OrderRepository"
    And the messages appear in source order

  @implemented
  Scenario: Call depth is configurable
    Given the setting "lsp-uml.sequence.maxDepth" is 2
    When I generate a sequence diagram for "placeOrder"
    Then calls are expanded transitively up to depth 2
    And calls beyond depth 2 are shown as collapsed messages marked as truncated

  # Implemented on the interactive canvas (boards/project-backlog/28,
  # decisions/14-canvas-sequence-layout.md): a truncated message carries a
  # clickable affordance, the webview posts `expandCall`, the host re-walks from
  # that callable and folds the answer in with `mergeCallGraphs` — which appends
  # lifelines rather than re-sorting them and re-nests the new messages under
  # their own caller, so the rest of the diagram is preserved. The PlantUML
  # preview has no click target, so this scenario is canvas-only by nature.
  @canvas @implemented
  Scenario: Expanding depth from within the diagram
    Given a rendered sequence diagram for "placeOrder" truncated at depth 1
    When I request expansion of the truncated call "PaymentGateway.charge"
    Then the outgoing calls of "charge" are harvested and added to the diagram
    And the rest of the diagram is preserved

  @implemented
  Scenario: Recursive and repeated calls are honestly represented
    Given "OrderRepository.save" calls itself recursively
    When I generate a sequence diagram for "placeOrder"
    Then the recursive call is drawn as a self-message annotated as recursive
    And the recursion is not expanded infinitely

  @implemented
  Scenario: Static call data cannot promise runtime order or conditions
    When I generate a sequence diagram for a method containing conditional calls
    Then the diagram carries a note that message order and branching reflect static call sites, not observed execution

  @proposed
  Scenario Outline: Sequence diagrams across languages
    Given a <language> project with an active language server supporting call hierarchy
    When I right-click the function "<function>" and choose "lsp-uml: Sequence Diagram"
    Then a sequence diagram of its outgoing calls is rendered

    Examples:
      | language   | function      |
      | TypeScript | placeOrder    |
      | Python     | process_refund|
      | Java       | shipOrder     |
