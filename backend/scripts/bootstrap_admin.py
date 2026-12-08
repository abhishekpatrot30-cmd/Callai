"""
CallMate AI runs in strict single-tenant private user mode.
Admin and Superadmin account bootstrapping is intentionally disabled.
"""


async def bootstrap_superadmin():
    return None
