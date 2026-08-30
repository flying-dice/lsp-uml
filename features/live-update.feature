Feature: Live diagrams that track the code
  As an engineer refactoring with a diagram open
  I want the diagram to refresh as the code changes, or to be pinned when I want a snapshot
  So that what I see stays trustworthy without regenerating by hand

  Background:
    Given a workspace with an active language server
    And a class diagram for "OrderService" is open

  @implemented
  Scenario: Diagram refreshes on save
    Given the setting "lsp-uml.refreshOnSave" is enabled
    When I add a method "cancelOrder" to "OrderService" and save the file
    Then the diagram is re-harvested and re-rendered
    And "cancelOrder" appears among the members of "OrderService"

  @implemented
  Scenario: Stale indicator when auto-refresh is off
    Given the setting "lsp-uml.refreshOnSave" is disabled
    When I save a change to a file that contributed to the diagram
    Then the diagram view shows a stale indicator
    And the diagram content is unchanged until I refresh it

  @implemented
  Scenario: Manual refresh clears staleness
    Given the diagram shows a stale indicator
    When I choose "Refresh Diagram"
    Then the diagram is re-harvested and re-rendered from the current code
    And the stale indicator disappears

  @implemented
  Scenario: Edits to unrelated files do not mark the diagram stale
    When I save a change to a file whose symbols do not appear in the diagram
    Then the diagram shows no stale indicator

  @implemented
  Scenario: Pin a diagram to stop updates
    When I pin the diagram
    Then saves no longer trigger refreshes for it
    And the stale indicator is replaced by a pinned indicator
    When I unpin the diagram
    Then live updating resumes and staleness is re-evaluated

  @canvas @phase2 @implemented
  Scenario: Canvas layout survives a refresh
    Given the diagram is open on the interactive canvas and I have repositioned nodes
    When the diagram refreshes on save
    Then nodes that still exist keep my positions
    And new entities are laid out without disturbing them
