Feature: Derive a use-case view from a folder's call boundary
  As an engineer trying to understand what a module offers the rest of a codebase
  I want to right-click a folder and see which of its callables are used from outside, and by which modules
  So that I can read a package's real surface without tracing every import by hand

  # decisions/17-derived-use-case-view.md. The system boundary IS the folder; a
  # use case is a callable inside it that receives a call from outside; an actor
  # is the directory a caller lives in. Nothing here models human roles, and the
  # diagram says so on its own face.

  Background:
    Given a workspace with an active language server that supports call hierarchy
    And a folder "src/domain" holding the types "MediaItem", "Member", "Loan" and "Notifier"
    And a folder "src/services" whose "LendingService.checkout" calls "Member.addLoan", "MediaItem.describe" and "Notifier.notify"

  @implemented
  Scenario: Use cases for a folder
    When I right-click the folder "src/domain" in the Explorer
    And I choose "LSP UML: Use Case Diagram (derived)"
    Then a use-case diagram is rendered with "src/domain" as the system boundary
    And "Member.addLoan", "MediaItem.describe" and "Notifier.notify" appear as use cases inside it
    And "src/services" appears as an actor outside it
    And each actor is linked to the use cases its module calls

  @implemented
  Scenario: The actor is a module, and the diagram says so
    When I generate a use-case view for "src/domain"
    Then the actor is named after the caller's directory, not after a class or a person
    And the diagram carries a note that an actor here is a calling module, never a person or an external system
    And the diagram carries a note that only calls a static call hierarchy can see are counted

  @implemented
  Scenario: A callable used from several places in one module
    Given "LendingService" calls "Member.addLoan" from three different methods
    When I generate a use-case view for "src/domain"
    Then a single link joins "src/services" to "Member.addLoan"
    And the link is labelled with the number of call sites behind it

  @implemented
  Scenario: A callable nothing outside the folder calls is not shown, and its absence is counted
    Given "Loan.isOverdue" is called by nobody in the workspace
    When I generate a use-case view for "src/domain"
    Then "Loan.isOverdue" does not appear as a use case
    And the diagram reports how many scanned callables had no caller outside the boundary
    And the diagram states that this is not the same as those callables being unused

  @implemented
  Scenario: A folder nothing calls into
    When I generate a use-case view for "src/services"
    Then the system boundary is still drawn
    And the diagram states that nothing outside "src/services" was found calling into it
    And no actor is invented for the modules that merely import or re-export it

  @implemented
  Scenario: Calls from inside the folder are not uses of it
    Given "Book.describe" calls "super.describe()" within "src/domain"
    When I generate a use-case view for "src/domain"
    Then that call contributes no actor and no link

  # Measured against tsserver, boards/project-backlog/34: asked about an
  # abstract method, the incoming-call provider answers for the base declaration
  # and for every override. Each override really is a callable the folder offers
  # that the call can land on, so all of them are shown.
  @implemented
  Scenario: A call through an abstract type reaches every implementation the server names
    Given "checkout" calls "loanPeriodDays" on the abstract type "MediaItem"
    When I generate a use-case view for "src/domain"
    Then "MediaItem.loanPeriodDays" appears as a use case
    And the overrides the language server resolves the call to also appear

  @implemented
  Scenario: Constructing a type across the boundary is a use of it
    Given "checkout" writes "new Loan(...)"
    When I generate a use-case view for "src/domain"
    Then "Loan.constructor" appears as a use case linked to "src/services"

  @implemented
  Scenario: The scan is bounded, and the bound is disclosed
    Given the setting "lsp-uml.useCase.maxCallerLookups" is 10
    When I generate a use-case view for a folder holding more than ten callables
    Then only ten callables are asked about
    And the diagram reports how many of how many callables were scanned

  @implemented
  Scenario: The scan can be cancelled
    When I generate a use-case view for a large folder
    And I cancel the progress notification
    Then the command stops issuing requests
    And no diagram replaces the one already on screen

  @implemented
  Scenario: A language server with no call hierarchy
    Given the active language server reports no call hierarchy for any callable in the folder
    When I generate a use-case view for that folder
    Then I am told that callers cannot be found for this language
    And no empty diagram is shown in place of that explanation

  @implemented
  Scenario: A folder with nothing to ask about
    Given the folder holds no types the symbol provider reports
    When I generate a use-case view for that folder
    Then I am told that only methods and constructors of reported types can become use cases
    And the diagram already on screen is left alone

  @implemented
  Scenario: The view tracks the code it came from
    Given a rendered use-case view for "src/domain"
    When I save a file inside "src/domain"
    Then the view is re-derived and re-rendered

  # boards/project-backlog/34 review note, and the honest limit of the shape:
  # the session watches the boundary's own files, so a new call written in a
  # *caller* module is picked up by the next explicit refresh rather than on
  # save. Widening it would mean carrying every call site's file on the model.
  Scenario: A new call written outside the boundary refreshes the view on save
    Given a rendered use-case view for "src/domain"
    When I add a call to "Member.activeLoans" in "src/services/lendingService.ts" and save
    Then "Member.activeLoans" appears as a new use case

  # NOT implemented, and the shape below is the goal rather than today's
  # behaviour. A free function is not a member of a harvested type, so
  # `mapDocument` never yields one and it can never become a use case; what
  # happens today is the "folder with nothing to ask about" scenario above —
  # an honest refusal with the reason named. Written down because it is a limit
  # a reader will hit, not a defect to be quietly worked around.
  Scenario: A folder written as free functions
    Given "src/util" holds only exported functions at file scope
    And "src/api" calls two of them
    When I generate a use-case view for "src/util"
    Then those two functions appear as use cases
    And "src/api" appears as their actor

  # decisions/17, "Authored annotations (future)". The IR already carries
  # `provenance` and `declaredName` on both a use case and an actor, and the
  # emitter already draws an authored name beside the derived one; nothing reads
  # the tags yet. A follow-up card owns it.
  Scenario: An author names a use case in a doc comment
    Given "LendingService.checkout" carries the doc-comment tag "@usecase Check out a book"
    When I generate a use-case view for the folder holding it
    Then the use case is labelled "Check out a book" beside its symbol name
    And it is marked as declared rather than derived

  Scenario: An author declares a human actor
    Given a doc comment carries the tag "@actor Member"
    When I generate a use-case view for that folder
    Then "Member" appears as a declared actor
    And the derived module actors are still shown alongside it
