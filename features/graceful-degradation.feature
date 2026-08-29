Feature: Graceful degradation when the language server falls short
  As an engineer using whatever language server my stack provides
  I want diagrams to render whatever the server can report, with honest notices about the rest
  So that a limited server yields a sparser diagram, never a silent lie or a hard failure

  Background:
    Given a workspace containing the class "OrderService"

  Scenario: Server lacks type hierarchy support
    Given the active language server supports document symbols but not type hierarchy
    When I generate a class diagram for "OrderService"
    Then the diagram shows "OrderService" and its members
    And no inheritance or implementation edges are drawn
    And a visible notice states that inheritance edges are unavailable because the server does not provide type hierarchy

  Scenario: Server lacks call hierarchy support
    Given the active language server does not support call hierarchy
    When I attempt to generate a sequence diagram for the method "placeOrder"
    Then no partial sequence diagram is fabricated
    And a message explains that sequence diagrams require call hierarchy support from the active language server

  Scenario: Server supports a capability but returns an empty result
    Given the active language server supports type hierarchy
    And the type hierarchy request for "OrderService" returns no supertypes
    When I generate a class diagram for "OrderService"
    Then the diagram renders without inheritance edges
    And no missing-capability notice is shown, since the server answered

  Scenario: A single request fails or times out
    Given the references request fails while harvesting a component diagram
    When the diagram is rendered
    Then components from successful requests are drawn
    And a notice identifies which relationship data could not be harvested and why

  Scenario: No language server is active for the document
    Given the open file has no active language server
    When I right-click a symbol and attempt to generate any diagram
    Then no diagram is rendered
    And a clear error explains that no language server is active for this file
    And the error suggests installing or enabling a language extension

  Scenario: Notices name the responsible party
    When any degradation notice is shown
    Then it attributes the limitation to the active language server, not to lsp-uml
    And it names the missing capability in language server terms
