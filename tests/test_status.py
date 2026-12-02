from src.api.main import _compute_status


def test_clean_approval_on_the_last_round_is_approved():
    state = {"critic_approved": True, "iteration": 1, "max_iterations": 1, "critic_issues": []}
    assert _compute_status(state) == "APPROVED"


def test_forced_approval_with_open_issues_is_limit_reached():
    state = {"critic_approved": True, "iteration": 2, "max_iterations": 2, "critic_issues": ["unsupported claim"]}
    assert _compute_status(state) == "MAX_ITERATIONS_REACHED"


def test_not_approved_is_not_converged():
    state = {"critic_approved": False, "iteration": 1, "max_iterations": 3, "critic_issues": ["x"]}
    assert _compute_status(state) == "NOT_CONVERGED"