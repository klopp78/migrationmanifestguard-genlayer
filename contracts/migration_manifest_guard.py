# { "Depends": "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0" }

"""MigrationReadiness Desk v2: consensus-backed GenVM migration receipts."""

import genlayer
from genlayer.storage import DynArray, TreeMap
import hashlib
import json
import typing


V04_RUNNER = "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0"
STUDIO_NEXT_CHAIN_ID = 61997


class MigrationReadinessDesk(genlayer.contract.Contract):
    """Assess evidence-backed GenVM migration plans with validator consensus."""

    receipt_count: genlayer.u64
    latest_receipt_id: str
    receipts: TreeMap[str, str]
    receipt_ids: DynArray[str]

    def __init__(self):
        self.receipt_count = genlayer.u64(0)
        self.latest_receipt_id = ""

    @genlayer.public.view
    def get_receipt(self, receipt_id: str) -> str:
        return self.receipts.get(receipt_id.strip(), "")

    @genlayer.public.view
    def get_latest_receipt_id(self) -> str:
        return self.latest_receipt_id

    @genlayer.public.view
    def list_receipt_ids(self, offset: genlayer.u64, limit: genlayer.u64) -> str:
        start, size = int(offset), int(limit)
        if start < 0 or size < 1 or size > 50:
            raise Exception("invalid_page")
        return _canonical_json([self.receipt_ids[i] for i in range(start, min(start + size, len(self.receipt_ids)))])

    @genlayer.public.write
    def assess_migration(
        self,
        project_name: str,
        legacy_contract: str,
        source_url: str,
        migration_plan_url: str,
        application_url: str,
        target_network: str,
        target_chain_id: genlayer.u64,
        payable_entrypoint: str,
        nonce: str,
    ) -> str:
        """Create one immutable, validator-reviewed migration receipt."""
        owner = str(genlayer.message.sender_address).lower()
        manifest = _canonical_manifest(
            owner, project_name, legacy_contract, source_url, migration_plan_url,
            application_url, target_network, int(target_chain_id), payable_entrypoint, nonce,
        )
        manifest_hash = _sha256(_canonical_json(manifest))
        context = {"manifest": manifest, "manifest_hash": manifest_hash}

        def leader_fn():
            return _canonical_json(_evaluate(context))

        def validator_fn(leader_result) -> bool:
            if not isinstance(leader_result, genlayer.vm.Return):
                return False
            try:
                proposed = _parse_assessment(leader_result.calldata, context)
                independently_reviewed = _parse_assessment(_canonical_json(_evaluate(context)), context)
            except Exception:
                return False
            fields = [
                "decision", "reason_code", "manifest_hash", "source_snapshot_hash",
                "plan_snapshot_hash", "application_snapshot_hash", "snapshot_bundle_hash",
                "runner_verified", "payable_verified", "fee_path_verified", "assessment_hash",
            ]
            return all(proposed[key] == independently_reviewed[key] for key in fields)

        assessment = _parse_assessment(genlayer.vm.run_nondet_unsafe(leader_fn, validator_fn), context)
        self.receipt_count = genlayer.u64(int(self.receipt_count) + 1)
        sequence = int(self.receipt_count)
        receipt_id = "mrd_" + _parts([manifest_hash, assessment["assessment_hash"], str(sequence)])[:24]
        receipt = {
            "schema": "migration-readiness-desk.v2", "receipt_id": receipt_id,
            "sequence": sequence, "manifest": manifest, "manifest_hash": manifest_hash,
            "assessment": assessment, "created_at": _now(),
        }
        receipt["receipt_hash"] = _sha256(_canonical_json(receipt))
        self.receipts[receipt_id] = _canonical_json(receipt)
        self.receipt_ids.append(receipt_id)
        self.latest_receipt_id = receipt_id
        return receipt_id


def _evaluate(context: dict) -> dict:
    manifest = context["manifest"]
    source = _render(manifest["source_url"])
    plan = _render(manifest["migration_plan_url"])
    application = _render(manifest["application_url"])
    hashes = {
        "source_snapshot_hash": source["hash"], "plan_snapshot_hash": plan["hash"],
        "application_snapshot_hash": application["hash"],
    }
    hashes["snapshot_bundle_hash"] = _parts([context["manifest_hash"], hashes["source_snapshot_hash"], hashes["plan_snapshot_hash"], hashes["application_snapshot_hash"]])
    if not source["readable"] or not plan["readable"] or not application["readable"]:
        return _assessment("inconclusive", "evidence_unavailable", context, hashes, False, False, False)
    prompt = """You are a strict GenLayer GenVM migration reviewer. Review only the independently rendered source, migration plan, and live application below. Return minified JSON with decision (ready|needs_changes|inconclusive), reason_code (complete|runner_missing|payable_missing|fee_path_missing|network_mismatch|evidence_ambiguous), runner_verified (boolean), payable_verified (boolean), fee_path_verified (boolean). A ready decision requires: the official v0.4 runner, a named payable method replacing __receive__, Studio Next chain ID 61997, an explicit estimated-fee path for deploy/write, and a full state/data migration plan. Do not infer missing facts."""
    material = {
        "claimed_manifest": manifest, "source": source["content"],
        "migration_plan": plan["content"], "application": application["content"],
    }
    try:
        raw = json.loads(genlayer.nondet.exec_prompt(prompt + "\n" + _canonical_json(material)))
        decision = str(raw.get("decision", "inconclusive")).lower()
        reason = str(raw.get("reason_code", "evidence_ambiguous")).lower()
        runner_ok = raw.get("runner_verified") is True
        payable_ok = raw.get("payable_verified") is True
        fee_ok = raw.get("fee_path_verified") is True
    except Exception:
        decision, reason, runner_ok, payable_ok, fee_ok = "inconclusive", "evidence_ambiguous", False, False, False
    valid_decisions = ("ready", "needs_changes", "inconclusive")
    valid_reasons = ("complete", "runner_missing", "payable_missing", "fee_path_missing", "network_mismatch", "evidence_ambiguous")
    if decision not in valid_decisions or reason not in valid_reasons:
        decision, reason, runner_ok, payable_ok, fee_ok = "inconclusive", "evidence_ambiguous", False, False, False
    if decision == "ready" and (not runner_ok or not payable_ok or not fee_ok):
        decision, reason = "needs_changes", "evidence_ambiguous"
    return _assessment(decision, reason, context, hashes, runner_ok, payable_ok, fee_ok)


def _assessment(decision, reason, context, hashes, runner_ok, payable_ok, fee_ok) -> dict:
    output = {
        "decision": decision, "reason_code": reason, "manifest_hash": context["manifest_hash"],
        **hashes, "runner_verified": runner_ok, "payable_verified": payable_ok,
        "fee_path_verified": fee_ok,
    }
    output["assessment_hash"] = _sha256(_canonical_json(output))
    return output


def _canonical_manifest(owner, project, legacy_contract, source_url, plan_url, app_url, network, chain_id, payable, nonce) -> dict:
    if chain_id != STUDIO_NEXT_CHAIN_ID or network != "studio-next":
        raise Exception("target_must_be_studio_next_61997")
    return {
        "schema": "migration-readiness.v2", "owner": str(owner).lower(),
        "project_name": _text(project, "project_name", 3, 100), "legacy_contract": _address(legacy_contract),
        "source_url": _https_url(source_url, "invalid_source_url"),
        "migration_plan_url": _https_url(plan_url, "invalid_migration_plan_url"),
        "application_url": _https_url(app_url, "invalid_application_url"),
        "target_network": network, "target_chain_id": chain_id,
        "expected_runner": V04_RUNNER,
        "payable_entrypoint": _identifier(payable, "payable_entrypoint"),
        "nonce_hash": _digest(nonce, "invalid_nonce"),
    }


def _parse_assessment(raw: str, context: dict) -> dict:
    value = json.loads(raw)
    if value.get("decision") not in ("ready", "needs_changes", "inconclusive"):
        raise Exception("invalid_decision")
    if value.get("reason_code") not in ("complete", "runner_missing", "payable_missing", "fee_path_missing", "network_mismatch", "evidence_ambiguous", "evidence_unavailable"):
        raise Exception("invalid_reason")
    for key in ("manifest_hash", "source_snapshot_hash", "plan_snapshot_hash", "application_snapshot_hash", "snapshot_bundle_hash", "assessment_hash"):
        value[key] = _digest(value.get(key, ""), "invalid_assessment_hash")
    for key in ("runner_verified", "payable_verified", "fee_path_verified"):
        if not isinstance(value.get(key), bool):
            raise Exception("invalid_assessment_flag")
    if value["manifest_hash"] != context["manifest_hash"]:
        raise Exception("manifest_hash_mismatch")
    supplied = value.pop("assessment_hash")
    if _sha256(_canonical_json(value)) != supplied:
        raise Exception("assessment_hash_mismatch")
    value["assessment_hash"] = supplied
    return value


def _render(url: str) -> dict:
    try:
        content = " ".join(str(genlayer.nondet.web.render(url, mode="text")).split())
        if len(content) < 80:
            return {"readable": False, "content": "", "hash": _sha256("SOURCE_TOO_SHORT")}
        return {"readable": True, "content": content[:16000], "hash": _sha256(content)}
    except Exception:
        return {"readable": False, "content": "", "hash": _sha256("SOURCE_UNAVAILABLE")}


def _address(value) -> str:
    text = str(value).strip().lower()
    if len(text) != 42 or not text.startswith("0x") or any(ch not in "0123456789abcdef" for ch in text[2:]):
        raise Exception("invalid_legacy_contract")
    return text


def _https_url(value, error) -> str:
    text = str(value).strip()
    if not text.startswith("https://") or len(text) > 500 or any(ch in text for ch in "\n\r\t"):
        raise Exception(error)
    authority = text[8:].split("/", 1)[0]
    if not authority or "@" in authority or ":" in authority:
        raise Exception(error)
    return text


def _identifier(value, field) -> str:
    text = _text(value, field, 8, 80)
    if not text[0].isalpha() or any(not (ch.isalnum() or ch == "_") for ch in text):
        raise Exception("invalid_" + field)
    return text


def _text(value, field, minimum, maximum) -> str:
    text = " ".join(str(value).strip().split())
    if not minimum <= len(text) <= maximum:
        raise Exception("invalid_" + field)
    return text


def _digest(value, error) -> str:
    text = str(value).strip().lower()
    if len(text) != 64 or any(ch not in "0123456789abcdef" for ch in text):
        raise Exception(error)
    return text


def _canonical_json(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def _sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _parts(values: typing.Sequence[str]) -> str:
    return _sha256("".join(str(len(str(value))) + ":" + str(value) for value in values))


def _now() -> int:
    try:
        return int(genlayer.block.timestamp)
    except Exception:
        return 0
