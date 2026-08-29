@canvas @phase2
Feature: Interactive canvas exploration
  As an engineer exploring a diagram
  I want to navigate, expand, and jump to source from the canvas
  So that the diagram is a live map of the code rather than a static picture

  Background:
    Given a workspace with an active language server
    And a class diagram for "OrderService" is open on the interactive canvas

  @implemented
  Scenario: Pan and zoom
    When I pan the canvas
    Then the diagram moves with my gesture
    When I zoom the canvas
    Then the diagram scales smoothly around my focus point

  @implemented
  Scenario: Click a node to jump to source
    When I select the node "OrderService" and choose "Go to Source"
    Then the editor opens "src/orders/order-service.ts" at the line where "OrderService" is declared

  @implemented
  Scenario: Jump to a member's source
    When I select the member "placeOrder" on the "OrderService" node and choose "Go to Source"
    Then the editor opens at the declaration line of "placeOrder"

  @implemented
  Scenario: Expand and collapse members
    Given the node "OrderService" shows its members
    When I collapse the node "OrderService"
    Then only the entity name and kind remain visible
    When I expand the node "OrderService"
    Then its members are visible again

  @implemented
  Scenario: Pull in related types on demand
    Given the node "PaymentGateway" is on the canvas without its own relationships expanded
    When I choose "Expand Related Types" on "PaymentGateway"
    Then types related to "PaymentGateway" by inheritance, implementation, or association are harvested and added to the canvas
    And existing nodes keep their positions

  @implemented
  Scenario: Canvas follows the VS Code theme
    Given VS Code is using a dark theme
    Then the canvas nodes, edges, and background use colors derived from the active theme
    When the user switches to a light theme
    Then the canvas restyles to match without reloading the diagram

  @proposed
  Scenario: Remove a node from the canvas
    When I choose "Remove from Diagram" on the node "OrderRepository"
    Then the node and its edges disappear from the canvas
    And the underlying code is unchanged
