from __future__ import annotations

import ast
from typing import Any, Mapping


class BranchExpressionError(RuntimeError):
    pass


def _contains(haystack: Any, needle: Any) -> bool:
    return needle in haystack


def _starts_with(value: Any, prefix: Any) -> bool:
    return str(value).startswith(str(prefix))


def _ends_with(value: Any, suffix: Any) -> bool:
    return str(value).endswith(str(suffix))


_ALLOWED_FUNCTIONS = {
    "bool": bool,
    "contains": _contains,
    "endswith": _ends_with,
    "float": float,
    "int": int,
    "len": len,
    "lower": lambda value: str(value).lower(),
    "startswith": _starts_with,
    "str": str,
    "upper": lambda value: str(value).upper(),
}


def evaluate_branch_expression(expression: str, context: Mapping[str, Any] | None = None) -> bool:
    """Evaluate a small, safe boolean expression for branch routing.

    This intentionally supports only literals, comparisons, boolean operators,
    math, indexing, and a tiny allow-list of pure helper functions. It does not
    allow attributes, imports, comprehensions, assignments, lambdas, or arbitrary
    calls.
    """
    if not expression or not expression.strip():
        raise BranchExpressionError("Branch expression is required")

    try:
        tree = ast.parse(expression.strip(), mode="eval")
    except SyntaxError as exc:
        raise BranchExpressionError(f"Invalid branch expression: {exc.msg}") from exc

    names: dict[str, Any] = {
        "false": False,
        "null": None,
        "true": True,
        **dict(context or {}),
    }
    return bool(_eval_node(tree, names))


def _eval_node(node: ast.AST, names: Mapping[str, Any]) -> Any:
    if isinstance(node, ast.Expression):
        return _eval_node(node.body, names)
    if isinstance(node, ast.Constant):
        return node.value
    if isinstance(node, ast.List):
        return [_eval_node(item, names) for item in node.elts]
    if isinstance(node, ast.Tuple):
        return tuple(_eval_node(item, names) for item in node.elts)
    if isinstance(node, ast.Dict):
        return {
            _eval_node(key, names): _eval_node(value, names)
            for key, value in zip(node.keys, node.values)
        }
    if isinstance(node, ast.Name):
        if node.id in names:
            return names[node.id]
        raise BranchExpressionError(f"Unknown name '{node.id}'")
    if isinstance(node, ast.UnaryOp):
        operand = _eval_node(node.operand, names)
        if isinstance(node.op, ast.Not):
            return not operand
        if isinstance(node.op, ast.USub):
            return -operand
        if isinstance(node.op, ast.UAdd):
            return +operand
        raise BranchExpressionError("Unsupported unary operator")
    if isinstance(node, ast.BoolOp):
        if isinstance(node.op, ast.And):
            for value in node.values:
                result = _eval_node(value, names)
                if not result:
                    return result
            return result
        if isinstance(node.op, ast.Or):
            for value in node.values:
                result = _eval_node(value, names)
                if result:
                    return result
            return result
        raise BranchExpressionError("Unsupported boolean operator")
    if isinstance(node, ast.BinOp):
        left = _eval_node(node.left, names)
        right = _eval_node(node.right, names)
        if isinstance(node.op, ast.Add):
            return left + right
        if isinstance(node.op, ast.Sub):
            return left - right
        if isinstance(node.op, ast.Mult):
            return left * right
        if isinstance(node.op, ast.Div):
            return left / right
        if isinstance(node.op, ast.FloorDiv):
            return left // right
        if isinstance(node.op, ast.Mod):
            return left % right
        raise BranchExpressionError("Unsupported math operator")
    if isinstance(node, ast.Compare):
        left = _eval_node(node.left, names)
        for op, comparator in zip(node.ops, node.comparators):
            right = _eval_node(comparator, names)
            ok = _compare(left, op, right)
            if not ok:
                return False
            left = right
        return True
    if isinstance(node, ast.Subscript):
        value = _eval_node(node.value, names)
        index = _eval_node(node.slice, names)
        try:
            return value[index]
        except Exception as exc:
            raise BranchExpressionError(f"Could not read index/key {index!r}") from exc
    if isinstance(node, ast.Call):
        if not isinstance(node.func, ast.Name):
            raise BranchExpressionError("Only allow-listed function calls are supported")
        fn = _ALLOWED_FUNCTIONS.get(node.func.id)
        if not fn:
            raise BranchExpressionError(f"Function '{node.func.id}' is not allowed")
        args = [_eval_node(arg, names) for arg in node.args]
        kwargs = {kw.arg: _eval_node(kw.value, names) for kw in node.keywords if kw.arg}
        try:
            return fn(*args, **kwargs)
        except Exception as exc:
            raise BranchExpressionError(f"Function '{node.func.id}' failed: {exc}") from exc

    raise BranchExpressionError(f"Unsupported expression element: {type(node).__name__}")


def _compare(left: Any, op: ast.cmpop, right: Any) -> bool:
    if isinstance(op, ast.Eq):
        return left == right
    if isinstance(op, ast.NotEq):
        return left != right
    if isinstance(op, ast.Lt):
        return left < right
    if isinstance(op, ast.LtE):
        return left <= right
    if isinstance(op, ast.Gt):
        return left > right
    if isinstance(op, ast.GtE):
        return left >= right
    if isinstance(op, ast.In):
        return left in right
    if isinstance(op, ast.NotIn):
        return left not in right
    if isinstance(op, ast.Is):
        return left is right
    if isinstance(op, ast.IsNot):
        return left is not right
    raise BranchExpressionError("Unsupported comparison operator")
