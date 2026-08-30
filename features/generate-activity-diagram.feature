Feature: Generate an activity diagram from the call flow
  As an engineer trying to see the shape of an operation
  I want to render the calls a method makes as a flow of actions
  So that I can read the work it does in order, without stepping through a debugger

  # The honesty line this whole feature is built around
  # (decisions/18-call-flow-activity-view.md): an activity diagram is a
  # control-flow notation and LSP exposes no control flow. So this view draws the
  # workflow — the calls, in source order, nested — and says out loud that the
  # branches are missing rather than inventing them.

  Background:
    Given a workspace with an active language server that supports call hierarchy
    And the class "OrderService" has a method "placeOrder" that calls "InventoryService.reserve", "PaymentGateway.charge", and "OrderRepository.save"
    And "placeOrder" wraps the charge in an "if" and returns early when the reservation fails

  @implemented
  Scenario: Activity diagram for a method
    When I put the cursor in the method "placeOrder" in the editor
    And I choose "LSP UML: Activity Diagram"
    Then an activity diagram is rendered starting at "start" and ending at "stop"
    And an action appears for each outgoing call, labelled with the callee and its owner
    And the actions appear in the order the calls are written in the source

  @implemented
  Scenario: Decision points are never drawn, because they are never known
    When I generate an activity diagram for "placeOrder"
    Then no decision diamond appears in the diagram
    And the diagram carries the caveat "conditional logic is not visible to the language server: this shows calls in source order, not branches"
    And the diagram also carries the standing note that this is static call sites, not observed execution

  @implemented
  Scenario: Fan-out is drawn in order, not in parallel
    Given "placeOrder" makes three calls one after another
    When I generate an activity diagram for "placeOrder"
    Then the three actions are drawn one after another
    And no fork or join is drawn, because nothing observed says they run in parallel

  @implemented
  Scenario: A nested call is drawn inside the callable it was made from
    Given "InventoryService.reserve" calls "StockLevels.decrement"
    When I generate an activity diagram for "placeOrder"
    Then the action for "StockLevels.decrement" is drawn inside a partition named "InventoryService"
    And the partition sits directly under the action for "InventoryService.reserve"

  @implemented
  Scenario: Recursion is annotated, not looped
    Given "OrderRepository.save" calls itself recursively
    When I generate an activity diagram for "OrderRepository.save"
    Then the action is drawn exactly once
    And it is annotated as a recursive call that was not expanded again
    And no loop arrow is drawn back to it

  @implemented
  Scenario: Call depth is configurable, and where it stopped is marked
    Given the setting "lsp-uml.sequence.maxDepth" is 1
    When I generate an activity diagram for "placeOrder"
    Then calls beyond depth 1 are not expanded
    And each action the walk stopped at carries a note naming the depth limit
    And the action itself is still drawn, so it does not read as "this callee calls nothing"

  @implemented
  Scenario: One walk, two views
    When I generate a sequence diagram for "placeOrder"
    And I then generate an activity diagram for "placeOrder"
    Then both are built from the same call graph and the same settings
    And the activity diagram replaces the sequence diagram in the shared preview panel

  @implemented
  Scenario: The cursor is not inside a callable
    When I put the cursor on an import line
    And I choose "LSP UML: Activity Diagram"
    Then I am told an activity diagram needs a function or method
    And the diagram already on screen is left alone

  @proposed
  Scenario: Author-declared workflow step names
    # decisions/18, "Authored annotations". Declared metadata, never inference:
    # the name is read from a doc comment the author wrote, and the diagram
    # discloses that the label did not come from the language server.
    Given the function "reserve" carries the doc tag @activity("Reserve stock")
    When I generate an activity diagram for "placeOrder"
    Then the action for "reserve" is labelled "Reserve stock"
    And the diagram says that some action labels are author-declared rather than reported
    And no action is added, removed or reordered by the tag
