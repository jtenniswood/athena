"""Deliver cron output into a regular, profile-owned Hermes chat."""

import asyncio
import json
from functools import partial

DEDICATED_CHAT = "dedicated-chat"
NEW_CHAT_PER_RUN = "new-chat-per-run"
CHAT_DELIVERY_TARGETS = {
    DEDICATED_CHAT: "Create dedicated chat",
    NEW_CHAT_PER_RUN: "New chat on each run",
}


def _title_if_empty(sessions, session_id, name):
    from persistence.sqlite.conversation._store.titles import _set_session_title_in_transaction

    # Check and assign in one transaction so a rename racing a report wins.
    holder = sessions._store.holder()

    def write(conn):
        row = conn.execute("SELECT title FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if row is None or row["title"]:
            return
        duplicate = conn.execute(
            "SELECT id FROM sessions WHERE title = ? AND id <> ?", (name, session_id)).fetchone()
        title = f"{name} ({session_id[-8:]})" if duplicate else name
        _set_session_title_in_transaction(holder, conn, session_id, title, source="user")

    holder._execute_write(write)


async def _admit(authority, job_id, name, execution_id, text, diagnostic, destination):
    from gateway.owner_identity import host_owner_subject
    from gateway.session_authorities import owner_scope
    from gateway.session_contract import SessionActor
    from gateway.session_cron import _admit_local_delivery
    from gateway.session_local import commit_local_session, stage_local_session
    from gateway.session_persistence import authority_persistence
    from gateway.session_runtime_workers import tracked_write
    from hermes_cli.anon_auth import GUEST_MODEL
    from persistence.authority.bindings import local_session_id

    # Keep the original job-scoped identity for existing destinations. The
    # execution ID gives each per-run chat a stable identity across retries.
    request_id = f"athena:cron-delivery:{job_id}"
    if destination == NEW_CHAT_PER_RUN:
        request_id = f"athena:cron-run-delivery:{job_id}:{execution_id}"
    actor = SessionActor(host_owner_subject(), authority.profile_id,
                         frozenset({"session:create"}), "athena-cron")
    store = authority_persistence(authority)
    session_id = local_session_id(authority.profile_id, actor.subject, request_id)
    with owner_scope(authority):
        if store.sessions.get(session_id) is None:
            params = {"request_id": request_id, "source": "gui", "follow_profile_config": True}
            receipt = stage_local_session(authority, actor, params)
            if isinstance(receipt, dict):
                # A script-only job can deliver before any model is configured.
                # A valid receipt needs a model and the chat follows the profile's
                # actual selection when it is configured later.
                receipt["policy"]["model"] = receipt["policy"]["model"] or GUEST_MODEL
                await tracked_write(authority, partial(
                    commit_local_session, store, epoch=authority.epoch, receipt=receipt))
        await tracked_write(authority, partial(_title_if_empty, store.sessions, session_id, name))
        identity = json.dumps(["cron", destination, job_id, execution_id, diagnostic],
                              separators=(",", ":"))
        metadata = {"notification_category": "diagnostic"} if diagnostic else {}
        return await _admit_local_delivery(authority, session_id, text, metadata, identity=identity)


def deliver_to_cron_chat(job_id, name, execution_id, text, *, destination, diagnostic=False):
    """Submit a note to the gateway's existing durable session FIFO."""
    from gateway.session_cron import owner_for_home
    from hermes_constants import get_hermes_home
    from persistence.core.errors import AuthorityRefusal

    if not execution_id:
        return "Cron chat delivery requires a cron execution ID"
    owner = owner_for_home(get_hermes_home())
    if owner is None:
        return "Cron chat delivery requires the job profile's gateway"
    authority, loop = owner
    try:
        admitted = asyncio.run_coroutine_threadsafe(
            _admit(authority, job_id, name, execution_id, text, diagnostic, destination), loop).result(timeout=60)
    except (ValueError, KeyError, TimeoutError) as error:
        reason = error.reason if isinstance(error, AuthorityRefusal) else type(error).__name__
        return f"Cron chat delivery could not be confirmed ({reason})"
    return None if admitted else "Cron chat refused the delivery"
