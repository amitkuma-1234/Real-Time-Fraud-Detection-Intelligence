"""python -m app.cli set-role EMAIL admin|moderator|user"""
import sys

from sqlalchemy import select

from .db import SessionLocal
from .models import User
from .security import audit

if len(sys.argv) != 4 or sys.argv[1] != "set-role" or sys.argv[3] not in ("admin", "moderator", "user"):
    sys.exit(__doc__)
with SessionLocal() as db:
    u = db.scalar(select(User).where(User.email == sys.argv[2].lower()))
    if not u:
        sys.exit("No account has that email. Register in the app first.")
    u.role = sys.argv[3]
    audit(db, None, "cli.set_role", f"{u.id} {u.role}")
    db.commit()
    print(f"{u.email} is now {u.role}")
