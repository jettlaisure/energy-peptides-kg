"""Affiliate codes (typed at checkout, or applied by the link /r/<CODE>): manage affiliates and see commissions in the site's D1 database (web/src/lib/affiliate-rules.ts).
Affiliates are people with emails and payouts, so they live in D1 like orders, never in the knowledge graph.
Payouts are made by the owner by hand; `report` says what is owed, `paid` records that it was paid."""
from __future__ import annotations

import datetime as dt
import re

import yaml

from .orders import _d1
from .store import ROOT

CODE = re.compile(r"^[A-Z0-9-]{3,24}$")
EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _cfg() -> dict:
    site = yaml.safe_load((ROOT / "site.yaml").read_text())
    return {"domain": site.get("domain", "energypeptides.us"), **(site.get("affiliates") or {})}


def _q(v) -> str:
    """SQL literal. Values are validated before they get here; quotes are doubled regardless."""
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def code_of(raw: str) -> str:
    c = raw.strip().upper()
    if not CODE.match(c):
        raise ValueError("code must be 3-24 characters: letters, digits or '-'")
    return c


def link(code: str, path: str = "") -> str:
    return f"https://{_cfg()['domain']}/r/{code}" + (f"/{path.strip('/')}" if path.strip("/") else "")


def add(code: str, name: str, email: str, commission: float | None, discount: float | None, note: str | None, remote: bool) -> dict:
    cfg, c = _cfg(), code_of(code)
    email = email.strip().lower()
    if not EMAIL.match(email):
        raise ValueError("enter a valid email")
    pct = cfg.get("default_commission_pct", 15) if commission is None else commission
    disc = cfg.get("default_customer_discount_pct", 0) if discount is None else discount
    if not 0 <= pct <= cfg.get("max_commission_pct", 30):
        raise ValueError(f"commission must be 0-{cfg.get('max_commission_pct', 30)}%")
    if not 0 <= disc <= cfg.get("max_customer_discount_pct", 15):
        raise ValueError(f"customer discount must be 0-{cfg.get('max_customer_discount_pct', 15)}%")
    now = dt.datetime.now(dt.timezone.utc).isoformat()
    _d1(f"INSERT INTO affiliates (code, name, email, commission_pct, customer_discount_pct, status, created_at, note) "
        f"VALUES ({_q(c)}, {_q(name.strip())}, {_q(email)}, {_q(float(pct))}, {_q(float(disc))}, 'active', {_q(now)}, {_q(note)})", remote)
    return {"code": c, "commission_pct": pct, "customer_discount_pct": disc, "link": link(c)}


def update(code: str, remote: bool, status: str | None = None, commission: float | None = None, discount: float | None = None) -> None:
    cfg, c, sets = _cfg(), code_of(code), []
    if status:
        sets.append(f"status = {_q(status)}")
    if commission is not None:
        if not 0 <= commission <= cfg.get("max_commission_pct", 30):
            raise ValueError("commission out of range")
        sets.append(f"commission_pct = {_q(float(commission))}")   # applies to orders paid from now on
    if discount is not None:
        if not 0 <= discount <= cfg.get("max_customer_discount_pct", 15):
            raise ValueError("customer discount out of range")
        sets.append(f"customer_discount_pct = {_q(float(discount))}")
    if sets:
        _d1(f"UPDATE affiliates SET {', '.join(sets)} WHERE code = {_q(c)}", remote)


def listing(remote: bool) -> list[dict]:
    return _d1("SELECT a.code, a.name, a.status, a.commission_pct, a.customer_discount_pct, "
               "(SELECT COALESCE(SUM(clicks), 0) FROM affiliate_clicks k WHERE k.code = a.code) AS clicks, "
               "(SELECT COUNT(*) FROM affiliate_commissions m WHERE m.code = a.code AND m.status != 'reversed') AS orders "
               "FROM affiliates a ORDER BY a.code", remote)


def report(remote: bool, now: str | None = None) -> list[dict]:
    """Per affiliate: owed now (earned, past the hold), held (earned, still in the hold), refunds to take back
    (reversed after it was paid out), net paid so far (refunded commission not counted), and orders and sales by how the code arrived
    (link in an email, or typed from social). Cents."""
    now = now or dt.datetime.now(dt.timezone.utc).isoformat()
    return _d1(
        "SELECT a.code, a.name, a.email, "
        f"COALESCE(SUM(CASE WHEN m.status = 'earned' AND m.payable_at <= {_q(now)} THEN m.amount_cents END), 0) AS payable_cents, "
        f"COALESCE(SUM(CASE WHEN m.status = 'earned' AND m.payable_at > {_q(now)} THEN m.amount_cents END), 0) AS held_cents, "
        "COALESCE(SUM(CASE WHEN m.status = 'reversed' AND m.paid_at IS NOT NULL THEN m.amount_cents END), 0) AS clawback_cents, "
        "COALESCE(SUM(CASE WHEN m.status = 'paid' THEN m.amount_cents END), 0) AS paid_cents, "
        "COUNT(CASE WHEN m.status != 'reversed' THEN 1 END) AS orders, "
        "COUNT(CASE WHEN m.status != 'reversed' AND m.source = 'link' THEN 1 END) AS link_orders, "
        "COUNT(CASE WHEN m.status != 'reversed' AND m.source = 'code' THEN 1 END) AS code_orders, "
        "COALESCE(SUM(CASE WHEN m.status != 'reversed' AND m.source = 'link' THEN m.base_cents END), 0) AS link_sales_cents, "
        "COALESCE(SUM(CASE WHEN m.status != 'reversed' AND m.source = 'code' THEN m.base_cents END), 0) AS code_sales_cents "
        "FROM affiliates a LEFT JOIN affiliate_commissions m ON m.code = a.code GROUP BY a.code ORDER BY a.code", remote)


def mark_paid(code: str, ref: str, remote: bool, now: str | None = None) -> None:
    """Record a payout: commissions past the hold become paid, and refunds already taken back are settled."""
    c = code_of(code)
    now = now or dt.datetime.now(dt.timezone.utc).isoformat()
    _d1(f"UPDATE affiliate_commissions SET status = 'paid', paid_at = {_q(now)}, payout_ref = {_q(ref)} "
        f"WHERE code = {_q(c)} AND status = 'earned' AND payable_at <= {_q(now)}", remote)
    _d1(f"UPDATE affiliate_commissions SET status = 'clawed_back', payout_ref = COALESCE(payout_ref, '') || {_q(' / deducted: ' + ref)} "
        f"WHERE code = {_q(c)} AND status = 'reversed' AND paid_at IS NOT NULL", remote)
