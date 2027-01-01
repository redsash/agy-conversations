"""Unit and integration tests for bin/agy-conversations."""

from __future__ import annotations

import datetime
import importlib.machinery
import importlib.util
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
SCRIPT = REPO_ROOT / "bin" / "agy-conversations"

STRIPPED_ENV_VARS = {
    "AGY_CONVERSATIONS_HOME",
    "AGY_CONVERSATIONS_UI_DIR",
    "AGY_USAGE_PRICING",
    "AGY_CONFIG_DIR",
    "GEMINI_CONFIG_DIR",
    "XDG_CONFIG_HOME",
    "ENGINEERING_LOG_DIR",
    "ENGINEERING_LOG_SCRIPT",
    "ENGINEERING_LOG_HOOK_SKIP",
    "XDG_CACHE_HOME",
    "NO_COLOR",
}


def build_env(home_dir: Path, ui_dir: Path | None = None) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k not in STRIPPED_ENV_VARS}
    env["HOME"] = str(home_dir)
    env["XDG_CACHE_HOME"] = str(home_dir / ".cache")
    env["AGY_CONVERSATIONS_HOME"] = str(home_dir / ".gemini" / "config" / "agy-conversations")
    if ui_dir is not None:
        env["AGY_CONVERSATIONS_UI_DIR"] = str(ui_dir)
    return env


def run_cli(args: list[str], env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )


def iso_hours_ago(hours: float) -> str:
    dt = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)
    return dt.isoformat()


def create_summaries_db(db_path: Path, rows: list[dict[str, Any]], parents: list[tuple[str, str]] = ()) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """
        CREATE TABLE conversation_summaries (
            conversation_id TEXT PRIMARY KEY,
            title TEXT NOT NULL DEFAULT '',
            preview TEXT NOT NULL DEFAULT '',
            step_count INTEGER NOT NULL DEFAULT 0,
            last_modified_time TEXT NOT NULL DEFAULT '',
            workspace_uris TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT '',
            project_id TEXT NOT NULL DEFAULT '',
            agent_name TEXT NOT NULL DEFAULT '',
            parent_conversation_id TEXT NOT NULL DEFAULT '',
            nesting_depth INTEGER NOT NULL DEFAULT 0,
            not_fully_idle INTEGER NOT NULL DEFAULT 0,
            killed INTEGER NOT NULL DEFAULT 0,
            last_user_input_time TEXT NOT NULL DEFAULT '',
            group_id TEXT NOT NULL DEFAULT ''
        )
        """
    )
    conn.execute("CREATE TABLE conversation_parents (conversation_id TEXT PRIMARY KEY, parent_id TEXT NOT NULL)")
    for r in rows:
        conn.execute(
            """
            INSERT INTO conversation_summaries (
                conversation_id, title, preview, step_count, last_modified_time,
                workspace_uris, status, project_id, parent_conversation_id, not_fully_idle
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                r["id"],
                r.get("title", ""),
                r.get("preview", ""),
                r.get("step_count", 0),
                r.get("last_modified_time", ""),
                r.get("workspace_uris", ""),
                r.get("status", ""),
                r.get("project_id", ""),
                r.get("parent_conversation_id", ""),
                int(r.get("not_fully_idle", 0)),
            ),
        )
    for cid, pid in parents:
        conn.execute("INSERT INTO conversation_parents (conversation_id, parent_id) VALUES (?, ?)", (cid, pid))
    conn.commit()
    conn.close()


def write_transcript(base_dir: Path, conv_id: str, records: list[dict[str, Any]]) -> Path:
    log_path = base_dir / "brain" / conv_id / ".system_generated" / "logs" / "transcript_full.jsonl"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    log_path.write_text("\n".join(json.dumps(r) for r in records) + "\n", encoding="utf-8")
    return log_path


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def http_json(url: str, method: str = "GET", body: dict[str, Any] | None = None) -> tuple[int, Any]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if body is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=5) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


class TestAgyConversations(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.home = self.root / "home"
        self.cli_dir = self.home / ".gemini" / "antigravity-cli"
        self.desktop_dir = self.home / ".gemini" / "antigravity"
        self.ui_dir = self.root / "ui-dist"
        self.ui_dir.mkdir(parents=True)
        (self.ui_dir / "index.html").write_text("<!doctype html><title>test</title>", encoding="utf-8")

        self.ws_alpha = self.home / "workspace" / "alpha-app"
        self.ws_alpha.mkdir(parents=True)
        (self.ws_alpha / ".git").mkdir()
        (self.ws_alpha / ".git" / "HEAD").write_text("ref: refs/heads/feat/conv-manager\n", encoding="utf-8")

        self.ws_space = self.home / "workspace" / "my project"
        self.ws_space.mkdir(parents=True)

        self.env = build_env(self.home, self.ui_dir)

        self.id_a = "aaaa1111-0000-0000-0000-000000000001"
        self.id_b = "bbbb2222-0000-0000-0000-000000000002"
        self.id_c = "cccc3333-0000-0000-0000-000000000003"
        self.id_digest = "dddd4444-0000-0000-0000-000000000004"

        create_summaries_db(
            self.cli_dir / "conversation_summaries.db",
            [
                {
                    "id": self.id_a,
                    "title": "Alpha Architecture",
                    "step_count": 4,
                    "last_modified_time": iso_hours_ago(2),
                    "workspace_uris": json.dumps([self.ws_alpha.as_uri()]),
                },
                {
                    # Blank workspace in CLI DB, filled by desktop DB
                    "id": self.id_b,
                    "title": "Follow-up Handoff",
                    "step_count": 2,
                    "last_modified_time": iso_hours_ago(1),
                    "workspace_uris": "",
                },
                {
                    "id": self.id_c,
                    "title": "Spawned Child Task",
                    "step_count": 2,
                    "last_modified_time": iso_hours_ago(6),
                    "workspace_uris": json.dumps([self.ws_space.as_uri()]),
                    "parent_conversation_id": self.id_a,
                },
                {
                    "id": self.id_digest,
                    "title": "Internal Digest Run",
                    "step_count": 2,
                    "last_modified_time": iso_hours_ago(1),
                },
            ],
        )

        create_summaries_db(
            self.desktop_dir / "conversation_summaries.db",
            [
                {
                    "id": self.id_b,
                    "title": "",
                    "step_count": 2,
                    "last_modified_time": iso_hours_ago(3),
                    "workspace_uris": json.dumps([self.ws_alpha.as_uri()]),
                }
            ],
        )

        # Annotations
        ann_dir = self.cli_dir / "annotations"
        ann_dir.mkdir(parents=True)
        (ann_dir / f"{self.id_a}.pbtxt").write_text('title:"Alpha Architecture" pinned:true\n', encoding="utf-8")

        # Transcripts
        write_transcript(
            self.cli_dir,
            self.id_a,
            [
                {
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "created_at": iso_hours_ago(3),
                    "content": "<USER_REQUEST>\nDesign the alpha module cleanly.\n</USER_REQUEST>",
                },
                {
                    "type": "PLANNER_RESPONSE",
                    "source": "MODEL",
                    "created_at": iso_hours_ago(2),
                    "model": "gemini-4-neon-high",
                    "input_tokens": 100_000,
                    "cache_read_tokens": 80_000,
                    "output_tokens": 10_000,
                    "content": "Implemented core parser.\n\n- [ ] Add integration test for CLI\nWould you like me to benchmark caching next?",
                },
            ],
        )
        write_transcript(
            self.cli_dir,
            self.id_b,
            [
                {
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "created_at": iso_hours_ago(1),
                    "content": f"<USER_REQUEST>\n[agy-ref:{self.id_a} kind:handoff]\nFinish integration tests.\n</USER_REQUEST>",
                },
                {
                    "type": "PLANNER_RESPONSE",
                    "source": "MODEL",
                    "created_at": iso_hours_ago(1),
                    "model": "gemini-4-hydrogen-low",
                    "input_tokens": 50_000,
                    "cache_read_tokens": 0,
                    "output_tokens": 5_000,
                    "content": "Tests drafted.",
                },
            ],
        )
        write_transcript(
            self.cli_dir,
            self.id_digest,
            [
                {
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "created_at": iso_hours_ago(1),
                    "content": "<USER_REQUEST>\n[AGY_CONVERSATIONS_DIGEST]\nSummarize this.\n</USER_REQUEST>",
                }
            ],
        )

        # Fake conversation db file for disk measurement
        convs_dir = self.cli_dir / "conversations"
        convs_dir.mkdir(parents=True)
        (convs_dir / f"{self.id_a}.db").write_bytes(b"x" * 2048)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_merge_metrics_cache_and_internal_filtering(self) -> None:
        proc = run_cli(["list", "--json"], self.env)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        ids = {c["id"] for c in data["conversations"]}
        self.assertEqual(ids, {self.id_a, self.id_b, self.id_c})
        self.assertNotIn(self.id_digest, ids)

        by_id = {c["id"]: c for c in data["conversations"]}
        alpha = by_id[self.id_a]
        self.assertEqual(alpha["project_name"], "alpha-app")
        self.assertEqual(alpha["git_branch"], "feat/conv-manager")
        self.assertTrue(alpha["pinned"])
        self.assertEqual(alpha["last_context_tokens"], 180_000)
        self.assertEqual(alpha["context_pressure"], "high")
        self.assertEqual(alpha["user_turns"], 1)
        self.assertGreater(alpha["est_cost_usd"], 0)
        self.assertGreaterEqual(alpha["disk_bytes"], 2048)
        self.assertTrue(any("Add integration test" in x for x in alpha["heuristic_remaining"]))

        # Desktop DB merged workspace into id_b and decoded origins
        beta = by_id[self.id_b]
        self.assertEqual(beta["origins"], ["cli", "desktop"])
        self.assertEqual(beta["project_name"], "alpha-app")

        # Percent-encoded path decoded cleanly
        gamma = by_id[self.id_c]
        self.assertEqual(gamma["project_name"], "my project")

        # Cache file written and second run stays consistent
        cache_file = self.home / ".cache" / "agy-conversations" / "metrics-v1.json"
        self.assertTrue(cache_file.is_file())
        proc2 = run_cli(["list", "--json"], self.env)
        self.assertEqual(json.loads(proc2.stdout)["conversations"], data["conversations"])

        # --include-internal surfaces digest conversation
        proc_int = run_cli(["list", "--json", "--include-internal"], self.env)
        int_ids = {c["id"] for c in json.loads(proc_int.stdout)["conversations"]}
        self.assertIn(self.id_digest, int_ids)

    def test_list_outputs_full_ids(self) -> None:
        wide_env = dict(self.env, COLUMNS="180")
        narrow_env = dict(self.env, COLUMNS="110")

        for label, args, env in (
            ("wide", ["list"], wide_env),
            ("narrow", ["list"], narrow_env),
            ("compact", ["list", "--compact"], wide_env),
        ):
            with self.subTest(mode=label):
                proc = run_cli(args, env)
                self.assertEqual(proc.returncode, 0, proc.stderr)
                for conv_id in (self.id_a, self.id_b, self.id_c):
                    self.assertIn(conv_id, proc.stdout)

    def test_recent_turns_preserve_multiline_markdown(self) -> None:
        proc = run_cli(["show", "aaaa1111", "--json"], self.env)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        show = json.loads(proc.stdout)
        assistant_turns = [t for t in show["recent_turns"] if t["role"] == "assistant"]
        self.assertTrue(assistant_turns)
        text = assistant_turns[0]["text"]
        self.assertIn("\n\n- [ ] Add integration test for CLI\n", text)
        self.assertIn("Would you like me to benchmark caching next?", text)

    def test_detail_returns_all_untruncated_turns(self) -> None:
        conv_id = "ffff6666-0000-0000-0000-000000000006"
        conn = sqlite3.connect(str(self.cli_dir / "conversation_summaries.db"))
        conn.execute(
            "INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time, workspace_uris) VALUES (?, ?, ?, ?, ?)",
            (conv_id, "Long Transcript", 10, iso_hours_ago(0.5), json.dumps([self.ws_alpha.as_uri()])),
        )
        conn.commit()
        conn.close()

        records: list[dict[str, Any]] = []
        for idx in range(5):
            records.append({
                "type": "USER_INPUT",
                "source": "USER_EXPLICIT",
                "created_at": iso_hours_ago(1.0 - idx * 0.1),
                "content": f"<USER_REQUEST>\nUser message {idx}\n</USER_REQUEST>",
            })
            body = f"Assistant message {idx}\n"
            if idx == 2:
                body += ("Paragraph line.\n" * 400) + "END_SENTINEL_MARKER"
            records.append({
                "type": "PLANNER_RESPONSE",
                "source": "MODEL",
                "created_at": iso_hours_ago(0.95 - idx * 0.1),
                "content": body,
            })
        write_transcript(self.cli_dir, conv_id, records)

        proc = run_cli(["show", conv_id, "--json"], self.env)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        show = json.loads(proc.stdout)
        self.assertEqual(len(show["recent_turns"]), 10)
        self.assertGreater(len(show["recent_turns"][5]["text"]), 5000)
        self.assertIn("END_SENTINEL_MARKER", show["recent_turns"][5]["text"])

    def test_graph_auto_edges_and_formats(self) -> None:
        proc = run_cli(["graph", "--json"], self.env)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        g = json.loads(proc.stdout)
        edge_tuples = {(e["from"], e["to"], e["kind"], e["source"]) for e in g["edges"]}
        self.assertIn((self.id_a, self.id_b, "handoff", "auto-ref"), edge_tuples)
        self.assertIn((self.id_a, self.id_c, "spawned", "native"), edge_tuples)

        proc_m = run_cli(["graph", "--mermaid"], self.env)
        self.assertEqual(proc_m.returncode, 0, proc_m.stderr)
        self.assertIn("flowchart LR", proc_m.stdout)

        proc_d = run_cli(["graph", "--dot"], self.env)
        self.assertEqual(proc_d.returncode, 0, proc_d.stderr)
        self.assertIn("digraph agy_conversations", proc_d.stdout)

    def test_status_tag_next_link_search_and_handoff(self) -> None:
        self.assertEqual(run_cli(["status", "aaaa1111", "waiting", "--priority", "high", "--note", "Waiting on CI"], self.env).returncode, 0)
        self.assertEqual(run_cli(["tag", "aaaa1111", "+refactor", "+backend"], self.env).returncode, 0)
        self.assertEqual(run_cli(["tag", "aaaa1111", "-backend"], self.env).returncode, 0)
        self.assertEqual(run_cli(["next", "add", "aaaa1111", "Ship tests"], self.env).returncode, 0)
        self.assertEqual(run_cli(["next", "add", "aaaa1111", "Write docs"], self.env).returncode, 0)
        self.assertEqual(run_cli(["next", "done", "aaaa1111", "1"], self.env).returncode, 0)
        self.assertEqual(run_cli(["link", "bbbb2222", "cccc3333", "--kind", "blocks", "--label", "needs schema"], self.env).returncode, 0)

        show = json.loads(run_cli(["show", "aaaa1111", "--json"], self.env).stdout)
        self.assertEqual(show["status"], "waiting")
        self.assertEqual(show["status_source"], "manual")
        self.assertEqual(show["priority"], "high")
        self.assertEqual(show["tags"], ["refactor"])
        self.assertEqual(show["open_next_count"], 1)
        self.assertEqual(show["next"][1]["text"], "Write docs")

        # Search hits notes and next items
        s_res = json.loads(run_cli(["search", "Waiting on CI", "--json"], self.env).stdout)
        self.assertEqual(s_res["results"][0]["conversation"]["id"], self.id_a)

        # Handoff dry-run includes [agy-ref:<full_id> kind:handoff] and open next item
        h = json.loads(run_cli(["handoff", "aaaa1111", "--model", "gemini-4-neon-high", "--dry-run", "--json"], self.env).stdout)
        self.assertIn(f"[agy-ref:{self.id_a} kind:handoff]", h["brief"])
        self.assertIn("Write docs", h["brief"])
        self.assertIn("gemini-4-neon-high", h["command"])

        # Unlink removes manual edge
        self.assertEqual(run_cli(["unlink", "bbbb2222", "cccc3333", "--kind", "blocks"], self.env).returncode, 0)
        g2 = json.loads(run_cli(["graph", "--json"], self.env).stdout)
        self.assertFalse(any(e["from"] == self.id_b and e["to"] == self.id_c for e in g2["edges"]))

    def test_ui_http_api_roundtrip(self) -> None:
        port = find_free_port()
        proc = subprocess.Popen(
            [sys.executable, str(SCRIPT), "ui", "--port", str(port), "--no-open"],
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        base = f"http://127.0.0.1:{port}"
        try:
            # Wait for server to start
            ready = False
            for _ in range(40):
                try:
                    code, _ = http_json(f"{base}/api/overview")
                    if code == 200:
                        ready = True
                        break
                except Exception:
                    time.sleep(0.1)
            self.assertTrue(ready, "UI server did not become ready")

            # Serves static SPA index
            with urllib.request.urlopen(f"{base}/", timeout=5) as resp:
                html = resp.read().decode("utf-8")
                self.assertIn("<title>test</title>", html)

            # PATCH metadata
            code, updated = http_json(
                f"{base}/api/conversations/{self.id_a}",
                method="PATCH",
                body={"status": "experiment", "notes": "API note", "tags": ["ui"]},
            )
            self.assertEqual(code, 200)
            self.assertEqual(updated["status"], "experiment")
            self.assertEqual(updated["notes"], "API note")

            # POST next item
            code, updated2 = http_json(
                f"{base}/api/conversations/{self.id_a}/next",
                method="POST",
                body={"text": "Verify UI graph"},
            )
            self.assertEqual(code, 201)
            item_id = updated2["next"][0]["id"]

            # PATCH next item done
            code, updated3 = http_json(
                f"{base}/api/conversations/{self.id_a}/next/{item_id}",
                method="PATCH",
                body={"done": True},
            )
            self.assertEqual(code, 200)
            self.assertTrue(updated3["next"][0]["done"])

            # POST handoff brief
            code, handoff = http_json(
                f"{base}/api/conversations/{self.id_a}/handoff",
                method="POST",
                body={"kind": "branch", "model": "gemini-4-hydrogen-low", "focus": "Explore cache"},
            )
            self.assertEqual(code, 200)
            self.assertIn(f"[agy-ref:{self.id_a} kind:branch]", handoff["brief"])
            self.assertIn("Explore cache", handoff["brief"])

            # POST & DELETE link
            code, created = http_json(
                f"{base}/api/links",
                method="POST",
                body={"from": self.id_b, "to": self.id_c, "kind": "relates", "label": "shared"},
            )
            self.assertEqual(code, 201)
            edge_id = created["edge"]["id"]
            code, removed = http_json(f"{base}/api/links", method="DELETE", body={"id": edge_id})
            self.assertEqual(code, 200)
            self.assertEqual(removed["removed"], 1)

            # GET search
            code, sres = http_json(f"{base}/api/search?q=API%20note")
            self.assertEqual(code, 200)
            self.assertEqual(sres["results"][0]["conversation"]["id"], self.id_a)

            # Graph layout persistence
            code, ov0 = http_json(f"{base}/api/overview")
            self.assertEqual(code, 200)
            self.assertEqual(ov0["graph_layout"], {})

            code, lay1 = http_json(
                f"{base}/api/graph/layout",
                method="PATCH",
                body={"positions": {self.id_a: {"x": 120, "y": 48}, self.id_b: {"x": 380, "y": 90}}},
            )
            self.assertEqual(code, 200)
            self.assertEqual(lay1["graph_layout"][self.id_a], {"x": 120.0, "y": 48.0})
            self.assertEqual(lay1["graph_layout"][self.id_b], {"x": 380.0, "y": 90.0})

            code, ov1 = http_json(f"{base}/api/overview")
            self.assertEqual(code, 200)
            self.assertEqual(ov1["graph_layout"], lay1["graph_layout"])

            code, lay2 = http_json(
                f"{base}/api/graph/layout",
                method="PATCH",
                body={"positions": {self.id_a: None}},
            )
            self.assertEqual(code, 200)
            self.assertNotIn(self.id_a, lay2["graph_layout"])
            self.assertIn(self.id_b, lay2["graph_layout"])

            code, lay3 = http_json(
                f"{base}/api/graph/layout",
                method="PATCH",
                body={"positions": {}, "replace": True},
            )
            self.assertEqual(code, 200)
            self.assertEqual(lay3["graph_layout"], {})
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)
            if proc.stdout:
                proc.stdout.close()
            if proc.stderr:
                proc.stderr.close()

    def _seed_eng_log_store(self, eng_dir: Path) -> None:
        (eng_dir / "ledgers").mkdir(parents=True, exist_ok=True)
        (eng_dir / "pending").mkdir(parents=True, exist_ok=True)
        (eng_dir / "state").mkdir(parents=True, exist_ok=True)
        records = [
            {
                "record_type": "entry",
                "id": "20261220-1000-aa11",
                "created_at": iso_hours_ago(48),
                "file_path": "entries/2026/12/20261220-1000-aa11_alpha.md",
                "title": "Alpha parser lock",
                "summary": "Fixed parser deadlock with single-flight lock.",
                "project": "alpha-app",
                "session_shape": "diagnostic",
                "outcome": "partial",
                "confidence": "verified",
                "shelf_life": "evergreen",
                "actor": {"conversation_id": self.id_a},
                "metrics": {"friction": 4, "value": 5},
                "telemetry": {"agent_impact": "helpful", "agent_failure_modes": ["unverified-assumption"]},
                "belief_revisions": [
                    {
                        "assumed": "Buffer size caused stall",
                        "contradicted_by": "Trace showed re-entrant lock",
                        "revised_model": "Release lock before emitting callbacks",
                    }
                ],
                "dead_ends": [
                    {
                        "hypothesis": "Increase channel buffer",
                        "error_signature": "DEADLOCK_CALLBACK",
                        "why_failed": "Re-entrant callback waited on the same mutex",
                    }
                ],
                "rule_candidates": [
                    {"scope": "repo", "rule": "Release mutex before invoking callbacks"},
                    {"scope": "repo", "rule": "Keep parser hooks non-blocking"},
                ],
                "open_threads": ["Closed thread", "Benchmark lock contention"],
                "links": [],
            },
            {
                "record_type": "addendum",
                "target_id": "20261220-1000-aa11",
                "created_at": iso_hours_ago(24),
                "closed_threads": ["Closed thread"],
                "promoted_rules": ["Release mutex before invoking callbacks"],
            },
            {
                "record_type": "entry",
                "id": "20261221-1200-bb22",
                "created_at": iso_hours_ago(12),
                "file_path": "entries/2026/12/20261221-1200-bb22_handoff.md",
                "title": "Follow-up parser tests",
                "summary": "Added regression tests building on alpha entry.",
                "project": "alpha-app",
                "session_shape": "build",
                "outcome": "resolved",
                "confidence": "verified",
                "shelf_life": "evergreen",
                "actor": {"conversation_id": self.id_b},
                "metrics": {"friction": 2, "value": 4},
                "telemetry": {"agent_impact": "force-multiplier", "agent_failure_modes": []},
                "belief_revisions": [],
                "dead_ends": [],
                "rule_candidates": [],
                "open_threads": [],
                "links": [{"rel": "builds_on", "target_id": "20261220-1000-aa11"}],
            },
        ]
        (eng_dir / "ledgers" / "test.jsonl").write_text(
            "\n".join(json.dumps(r) for r in records) + "\n",
            encoding="utf-8",
        )
        (eng_dir / "pending" / f"{self.id_c}.json").write_text(
            json.dumps({
                "conversation_id": self.id_c,
                "created_at": iso_hours_ago(2),
                "retry_count": 1,
                "last_error": "mock timeout",
            }),
            encoding="utf-8",
        )

    def test_internal_distill_filtering(self) -> None:
        id_eng_distill = "eeee5555-0000-0000-0000-000000000005"
        conn = sqlite3.connect(str(self.cli_dir / "conversation_summaries.db"))
        conn.execute(
            "INSERT INTO conversation_summaries (conversation_id, title, step_count, last_modified_time) VALUES (?, ?, ?, ?)",
            (id_eng_distill, "Nightly Distill Run", 2, iso_hours_ago(0.5)),
        )
        conn.commit()
        conn.close()
        write_transcript(
            self.cli_dir,
            id_eng_distill,
            [
                {
                    "type": "USER_INPUT",
                    "source": "USER_EXPLICIT",
                    "created_at": iso_hours_ago(0.5),
                    "content": "<USER_REQUEST>\n[engineering-log-distill] Distill bookmark.\n</USER_REQUEST>",
                }
            ],
        )

        ids = {c["id"] for c in json.loads(run_cli(["list", "--json"], self.env).stdout)["conversations"]}
        self.assertNotIn(id_eng_distill, ids)
        ids_int = {
            c["id"]
            for c in json.loads(run_cli(["list", "--json", "--include-internal"], self.env).stdout)["conversations"]
        }
        self.assertIn(id_eng_distill, ids_int)

    def test_eng_log_read_join_graph_search_and_handoff(self) -> None:
        eng_dir = self.root / "eng-log"
        self._seed_eng_log_store(eng_dir)
        env = dict(self.env)
        env["ENGINEERING_LOG_DIR"] = str(eng_dir)

        logged_res = json.loads(run_cli(["list", "--json", "--eng-log", "logged"], env).stdout)
        self.assertEqual({c["id"] for c in logged_res["conversations"]}, {self.id_a, self.id_b})

        failed_res = json.loads(run_cli(["list", "--json", "--eng-log", "failed"], env).stdout)
        self.assertEqual({c["id"] for c in failed_res["conversations"]}, {self.id_c})

        show_a = json.loads(run_cli(["show", "aaaa1111", "--json"], env).stdout)
        el = show_a["eng_log"]
        self.assertEqual(el["status"], "logged")
        self.assertEqual(el["entry_id"], "20261220-1000-aa11")
        self.assertEqual(el["open_threads"], ["Benchmark lock contention"])
        self.assertEqual(len(el["graduated_rules"]), 1)
        self.assertEqual(len(el["rule_candidates"]), 1)
        self.assertEqual(el["friction"], 4)
        self.assertEqual(el["value"], 5)

        graph = json.loads(run_cli(["graph", "--json"], env).stdout)
        self.assertTrue(
            any(e["source"] == "eng-log" and e["from"] == self.id_a and e["to"] == self.id_b for e in graph["edges"]),
            graph["edges"],
        )

        s_res = json.loads(run_cli(["search", "DEADLOCK_CALLBACK", "--json"], env).stdout)
        self.assertEqual(s_res["results"][0]["conversation"]["id"], self.id_a)
        self.assertIn("eng-log", s_res["results"][0]["sources"])

        h_with = json.loads(run_cli(["handoff", "aaaa1111", "--dry-run", "--json"], env).stdout)
        self.assertIn("## Known Traps & Guardrails (engineering-log)", h_with["brief"])
        self.assertIn("DEADLOCK_CALLBACK", h_with["brief"])
        self.assertIn("Keep parser hooks non-blocking", h_with["brief"])
        self.assertIn("Release lock before emitting callbacks", h_with["brief"])

        h_without = json.loads(run_cli(["handoff", "aaaa1111", "--no-eng-log", "--dry-run", "--json"], env).stdout)
        self.assertNotIn("## Known Traps & Guardrails (engineering-log)", h_without["brief"])

    def test_eng_log_write_actions_cli_http_and_digest_skip_guard(self) -> None:
        eng_dir = self.root / "eng-log-actions"
        self._seed_eng_log_store(eng_dir)

        # Remove pending stub for id_c so we test queuing id_c cleanly
        (eng_dir / "pending" / f"{self.id_c}.json").unlink()
        call_log = self.root / "mock_eng_calls.jsonl"
        mock_eng = self.root / "mock_eng_log.py"
        mock_eng.write_text(
            "#!/usr/bin/env python3\n"
            "import json, os, sys\n"
            "from pathlib import Path\n"
            f"log_path = Path({str(call_log)!r})\n"
            "args = sys.argv[1:]\n"
            "cmd = args[0]\n"
            "store_dir = Path(args[args.index('--dir') + 1])\n"
            "raw_in = '' if sys.stdin.isatty() else sys.stdin.read()\n"
            "with log_path.open('a', encoding='utf-8') as f:\n"
            "    f.write(json.dumps({'cmd': cmd, 'args': args, 'skip': os.environ.get('ENGINEERING_LOG_HOOK_SKIP')}) + '\\n')\n"
            "if cmd == 'hook':\n"
            "    payload = json.loads(raw_in or '{}')\n"
            "    cid = payload['conversationId']\n"
            "    (store_dir / 'pending').mkdir(parents=True, exist_ok=True)\n"
            "    (store_dir / 'pending' / f'{cid}.json').write_text(json.dumps({'conversation_id': cid, 'retry_count': 0}), encoding='utf-8')\n"
            "    print(json.dumps({'decision': 'allow'}))\n"
            "elif cmd == 'distill':\n"
            "    import datetime\n"
            "    cid = args[args.index('--id') + 1]\n"
            "    (store_dir / 'pending' / f'{cid}.json').unlink(missing_ok=True)\n"
            "    now_ts = datetime.datetime.now(datetime.timezone.utc).isoformat()\n"
            "    rec = {'record_type': 'entry', 'id': '20261223-0800-cc33', 'created_at': now_ts, 'title': 'Distilled child', 'project': 'my-project', 'actor': {'conversation_id': cid}}\n"
            "    with (store_dir / 'ledgers' / 'test.jsonl').open('a', encoding='utf-8') as f:\n"
            "        f.write(json.dumps(rec) + '\\n')\n"
            "    print(json.dumps({'status': 'ok', 'logged': [{'entry_id': rec['id'], 'title': rec['title']}], 'appended': [], 'skipped': [], 'failed': []}))\n"
            "elif cmd == 'append':\n"
            "    import datetime\n"
            "    tid = args[args.index('--id') + 1]\n"
            "    payload = json.loads(raw_in or '{}')\n"
            "    now_ts = datetime.datetime.now(datetime.timezone.utc).isoformat()\n"
            "    rec = {'record_type': 'addendum', 'target_id': tid, 'created_at': now_ts, 'closed_threads': payload.get('closed_threads', [])}\n"
            "    with (store_dir / 'ledgers' / 'test.jsonl').open('a', encoding='utf-8') as f:\n"
            "        f.write(json.dumps(rec) + '\\n')\n"
            "    print(json.dumps({'status': 'ok', 'addendum_id': 'add-1'}))\n",
            encoding="utf-8",
        )
        mock_eng.chmod(0o755)

        # Mock agy binary for digest skip-guard + clean --yes check
        bin_dir = self.root / "mock-bin"
        bin_dir.mkdir()
        agy_log = self.root / "mock_agy_calls.jsonl"
        mock_agy = bin_dir / "agy"
        mock_agy.write_text(
            "#!/usr/bin/env python3\n"
            "import json, os, sys\n"
            f"with open({str(agy_log)!r}, 'a', encoding='utf-8') as f:\n"
            "    f.write(json.dumps({'argv': sys.argv[1:], 'skip': os.environ.get('ENGINEERING_LOG_HOOK_SKIP')}) + '\\n')\n"
            "if '-p' in sys.argv:\n"
            "    print(json.dumps({'conversation_id': 'ephem-dig-77', 'structured_output': {\n"
            "        'one_liner': 'Mock digest summary',\n"
            "        'what_was_done': ['Done item'],\n"
            "        'whats_remaining': [],\n"
            "        'suggested_next': [],\n"
            "        'suggested_status': 'paused',\n"
            "        'handoff_context': 'Context'\n"
            "    }}))\n"
            "else:\n"
            "    sys.exit(0)\n",
            encoding="utf-8",
        )
        mock_agy.chmod(0o755)

        env = dict(self.env)
        env["ENGINEERING_LOG_DIR"] = str(eng_dir)
        env["ENGINEERING_LOG_SCRIPT"] = str(mock_eng)
        env["PATH"] = f"{bin_dir}:{env.get('PATH', '')}"

        # CLI log-queue & close-thread & digest skip guard
        lq = run_cli(["log-queue", "cccc3333", "--json"], env)
        self.assertEqual(lq.returncode, 0, lq.stderr)
        self.assertEqual(json.loads(lq.stdout)["status"], "queued")

        ct = run_cli(["close-thread", "20261220-1000-aa11", "Benchmark lock contention", "--json"], env)
        self.assertEqual(ct.returncode, 0, ct.stderr)

        dg = run_cli(["digest", "aaaa1111", "--json"], env)
        self.assertEqual(dg.returncode, 0, dg.stderr)
        agy_calls = [json.loads(ln) for ln in agy_log.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(len(agy_calls), 2, agy_calls)
        self.assertEqual(agy_calls[0]["skip"], "1")
        self.assertEqual(agy_calls[1]["argv"], ["conversations", "clean", "--yes", "ephem-dig-77"])
        self.assertEqual(agy_calls[1]["skip"], "1")

        # HTTP API roundtrip (overview + log-queue + distill + threads/close)
        port = find_free_port()
        proc = subprocess.Popen(
            [sys.executable, str(SCRIPT), "ui", "--port", str(port), "--no-open"],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        base = f"http://127.0.0.1:{port}"
        try:
            ready = False
            for _ in range(40):
                try:
                    code, ov = http_json(f"{base}/api/overview")
                    if code == 200:
                        ready = True
                        break
                except Exception:
                    time.sleep(0.1)
            self.assertTrue(ready, "UI server did not become ready")
            self.assertTrue(ov["stats"]["eng_log_available"])
            self.assertEqual(ov["stats"]["eng_log_logged"], 2)
            self.assertEqual(ov["stats"]["eng_log_queued"], 1)
            self.assertEqual(ov["stats"]["eng_log_open_threads"], 0)

            code, lq_http = http_json(
                f"{base}/api/conversations/{self.id_c}/log-queue",
                method="POST",
                body={"force": True},
            )
            self.assertEqual(code, 200)
            self.assertEqual(lq_http["eng_log"]["status"], "queued")

            code, d_http = http_json(
                f"{base}/api/conversations/{self.id_c}/distill",
                method="POST",
                body={"sync_rules": True},
            )
            self.assertEqual(code, 200)
            self.assertEqual(d_http["detail"]["eng_log"]["status"], "logged")
            self.assertEqual(d_http["detail"]["eng_log"]["entry_id"], "20261223-0800-cc33")

            code, c_http = http_json(
                f"{base}/api/eng-log/threads/close",
                method="POST",
                body={"entry_id": "20261220-1000-aa11", "text": "Another thread"},
            )
            self.assertEqual(code, 200)
            self.assertEqual(c_http["status"], "ok")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)
            if proc.stdout:
                proc.stdout.close()
            if proc.stderr:
                proc.stderr.close()

    def test_ui_auto_build_staleness_and_serve_removed(self) -> None:
        # `serve` subcommand should be removed; `ui --help` should document --no-build
        serve_res = run_cli(["serve", "--no-open"], self.env)
        self.assertNotEqual(serve_res.returncode, 0)

        help_res = run_cli(["ui", "--help"], self.env)
        self.assertEqual(help_res.returncode, 0, help_res.stderr)
        self.assertIn("--no-build", help_res.stdout)

        # Load CLI module to test freshness & auto-build helpers directly
        loader = importlib.machinery.SourceFileLoader("agy_conversations_mod", str(SCRIPT))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        assert spec is not None
        mod = importlib.util.module_from_spec(spec)
        loader.exec_module(mod)

        ui_dir = self.root / "mock-ui"
        src_dir = ui_dir / "src"
        dist_dir = ui_dir / "dist"
        src_dir.mkdir(parents=True)
        (ui_dir / "package.json").write_text('{"name": "mock-ui"}\n', encoding="utf-8")
        app_svelte = src_dir / "App.svelte"
        app_svelte.write_text("<h1>v1</h1>\n", encoding="utf-8")

        bin_dir = self.root / "mock-pnpm-bin"
        bin_dir.mkdir()
        pnpm_log = self.root / "mock_pnpm.log"
        mock_pnpm = bin_dir / "pnpm"
        mock_pnpm.write_text(
            "#!/usr/bin/env python3\n"
            "import json, sys\n"
            "from pathlib import Path\n"
            f"log_path = Path({str(pnpm_log)!r})\n"
            "args = sys.argv[1:]\n"
            "with log_path.open('a', encoding='utf-8') as f:\n"
            "    f.write(json.dumps(args) + '\\n')\n"
            "if 'build' in args:\n"
            "    ui_root = Path(args[args.index('--dir') + 1])\n"
            "    dist = ui_root / 'dist'\n"
            "    dist.mkdir(parents=True, exist_ok=True)\n"
            "    (dist / 'index.html').write_text('<!doctype html><title>built</title>', encoding='utf-8')\n",
            encoding="utf-8",
        )
        mock_pnpm.chmod(0o755)

        def read_pnpm_calls() -> list[list[str]]:
            if not pnpm_log.is_file():
                return []
            return [json.loads(line) for line in pnpm_log.read_text(encoding="utf-8").splitlines() if line.strip()]

        with mock.patch.dict(os.environ, {"PATH": f"{bin_dir}:{os.environ.get('PATH', '')}"}):
            # Missing dist triggers install + build and writes .build-hash
            self.assertTrue(mod.ensure_ui_built(dist_dir, ui_dir=ui_dir))
            calls = read_pnpm_calls()
            self.assertEqual(len(calls), 2)
            self.assertIn("install", calls[0])
            self.assertIn("build", calls[1])
            hash_file = dist_dir / mod.UI_BUILD_HASH_FILENAME
            self.assertTrue(hash_file.is_file())
            hash_v1 = hash_file.read_text(encoding="utf-8").strip()

            # Fresh dist skips rebuild
            self.assertTrue(mod.ensure_ui_built(dist_dir, ui_dir=ui_dir))
            self.assertEqual(len(read_pnpm_calls()), 2)

            # Content change with older mtime is still detected as stale via hash
            index_mtime = (dist_dir / "index.html").stat().st_mtime
            app_svelte.write_text("<h1>v2</h1>\n", encoding="utf-8")
            os.utime(app_svelte, (index_mtime - 600, index_mtime - 600))
            state, _ = mod.check_ui_freshness(ui_dir, dist_dir)
            self.assertEqual(state, "stale")
            self.assertTrue(mod.ensure_ui_built(dist_dir, ui_dir=ui_dir))
            self.assertEqual(len(read_pnpm_calls()), 4)
            hash_v2 = hash_file.read_text(encoding="utf-8").strip()
            self.assertNotEqual(hash_v1, hash_v2)

            # Missing .build-hash fallback: newer index.html -> fresh (recreates .build-hash)
            hash_file.unlink()
            now_ts = time.time()
            os.utime(app_svelte, (now_ts - 60, now_ts - 60))
            os.utime(dist_dir / "index.html", (now_ts, now_ts))
            self.assertEqual(mod.check_ui_freshness(ui_dir, dist_dir)[0], "fresh")
            self.assertTrue(hash_file.is_file())
            self.assertEqual(len(read_pnpm_calls()), 4)

            # Missing .build-hash fallback: newer source -> stale (triggers rebuild)
            hash_file.unlink()
            os.utime(app_svelte, (now_ts + 60, now_ts + 60))
            self.assertEqual(mod.check_ui_freshness(ui_dir, dist_dir)[0], "stale")
            self.assertTrue(mod.ensure_ui_built(dist_dir, ui_dir=ui_dir))
            self.assertEqual(len(read_pnpm_calls()), 6)

            # skip_build=True skips rebuild even when dist is missing
            (dist_dir / "index.html").unlink()
            self.assertTrue(mod.ensure_ui_built(dist_dir, ui_dir=ui_dir, skip_build=True))
            self.assertEqual(len(read_pnpm_calls()), 6)

        # Missing pnpm on PATH: stale existing dist falls back gracefully; missing dist returns False
        with mock.patch.object(mod.shutil, "which", return_value=None):
            self.assertFalse(mod.ensure_ui_built(dist_dir, ui_dir=ui_dir))
            (dist_dir / "index.html").write_text("<!doctype html><title>old</title>", encoding="utf-8")
            hash_file.write_text("outdated-hash\n", encoding="utf-8")
            self.assertTrue(mod.ensure_ui_built(dist_dir, ui_dir=ui_dir))

    def test_find_eng_log_script_discovery_locations(self) -> None:
        loader = importlib.machinery.SourceFileLoader("agy_conversations_disc", str(SCRIPT))
        spec = importlib.util.spec_from_loader(loader.name, loader)
        assert spec is not None
        mod = importlib.util.module_from_spec(spec)
        loader.exec_module(mod)

        def write_script(path: Path) -> Path:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("#!/usr/bin/env python3\n", encoding="utf-8")
            return path.resolve()

        def make_case_env(name: str) -> tuple[Path, Path, Path, dict[str, str]]:
            base = self.root / f"disc-{name}"
            fake_home = base / "home"
            fake_cwd = base / "cwd"
            fake_script = base / "repo" / "bin" / "agy-conversations"
            fake_home.mkdir(parents=True, exist_ok=True)
            fake_cwd.mkdir(parents=True, exist_ok=True)
            fake_script.parent.mkdir(parents=True, exist_ok=True)
            env = {
                "HOME": str(fake_home),
                "XDG_CONFIG_HOME": str(fake_home / ".config"),
            }
            return fake_home, fake_cwd, fake_script, env

        def run_find(
            fake_cwd: Path,
            fake_script: Path,
            env: dict[str, str],
            workspace_path: str | Path | None = None,
        ) -> Path | None:
            with (
                mock.patch.dict(os.environ, env, clear=True),
                mock.patch.object(mod.Path, "cwd", return_value=fake_cwd),
                mock.patch.object(mod.shutil, "which", return_value=None),
            ):
                return mod.find_eng_log_script(workspace_path=workspace_path, _script_file=fake_script)

        # Negative case: nothing installed
        _, cwd, script_file, env = make_case_env("none")
        self.assertIsNone(run_find(cwd, script_file, env))

        # ENGINEERING_LOG_SCRIPT as file path and as skill directory path
        home, cwd, script_file, env = make_case_env("env-override")
        env_target = write_script(home / "custom-loc" / "engineering-log" / "scripts" / "eng_log.py")
        env["ENGINEERING_LOG_SCRIPT"] = str(env_target)
        self.assertEqual(run_find(cwd, script_file, env), env_target)
        env["ENGINEERING_LOG_SCRIPT"] = str(home / "custom-loc" / "engineering-log")
        self.assertEqual(run_find(cwd, script_file, env), env_target)

        # ~/.gemini/antigravity/skills/engineering-log/scripts/eng_log.py
        home, cwd, script_file, env = make_case_env("ag-skills")
        ag_target = write_script(home / ".gemini" / "antigravity" / "skills" / "engineering-log" / "scripts" / "eng_log.py")
        self.assertEqual(run_find(cwd, script_file, env), ag_target)

        # ~/.gemini/antigravity/global_skills/engineering-log/scripts/eng_log.py
        home, cwd, script_file, env = make_case_env("ag-global-skills")
        gs_target = write_script(home / ".gemini" / "antigravity" / "global_skills" / "engineering-log" / "scripts" / "eng_log.py")
        self.assertEqual(run_find(cwd, script_file, env), gs_target)

        # ~/.gemini/config/plugins/my-bundle/skills/engineering-log/scripts/eng_log.py
        home, cwd, script_file, env = make_case_env("plugin")
        pl_target = write_script(home / ".gemini" / "config" / "plugins" / "my-bundle" / "skills" / "engineering-log" / "scripts" / "eng_log.py")
        self.assertEqual(run_find(cwd, script_file, env), pl_target)

        # ~/.gemini/config/skills.json with entries, recursive inherits, and cycle guard
        home, cwd, script_file, env = make_case_env("skills-json")
        cfg_dir = home / ".gemini" / "config"
        cfg_dir.mkdir(parents=True, exist_ok=True)
        shared_dir = home / "shared-skills"
        sj_target = write_script(shared_dir / "engineering-log" / "scripts" / "eng_log.py")
        inherited_json = cfg_dir / "inherited-skills.json"
        skills_json = cfg_dir / "skills.json"
        inherited_json.write_text(
            json.dumps({
                "inherits": [{"path": str(skills_json)}],
                "entries": [{"path": str(shared_dir)}],
            }),
            encoding="utf-8",
        )
        skills_json.write_text(
            json.dumps({
                "inherits": [{"path": str(inherited_json)}],
                "entries": [{"path": str(home / "empty-skills")}],
            }),
            encoding="utf-8",
        )
        self.assertEqual(run_find(cwd, script_file, env), sj_target)

        # Cycle-only skills.json returns None without recursing forever
        skills_json.write_text(json.dumps({"inherits": [{"path": str(skills_json)}]}), encoding="utf-8")
        self.assertIsNone(run_find(cwd, script_file, env))

        # ~/.gemini/config/plugins.json with entries
        home, cwd, script_file, env = make_case_env("plugins-json")
        cfg_dir = home / ".gemini" / "config"
        cfg_dir.mkdir(parents=True, exist_ok=True)
        ext_plugins = home / "ext-plugins"
        pj_target = write_script(ext_plugins / "bundle" / "skills" / "engineering-log" / "scripts" / "eng_log.py")
        (cfg_dir / "plugins.json").write_text(
            json.dumps({"entries": [{"path": str(ext_plugins)}]}),
            encoding="utf-8",
        )
        self.assertEqual(run_find(cwd, script_file, env), pj_target)

        # ~/.gemini/config/hooks.json with $HOME/... and quoted path containing spaces
        home, cwd, script_file, env = make_case_env("hooks-home")
        cfg_dir = home / ".gemini" / "config"
        cfg_dir.mkdir(parents=True, exist_ok=True)
        hk_target = write_script(home / "opt" / "eng-log" / "scripts" / "eng_log.py")
        (cfg_dir / "hooks.json").write_text(
            json.dumps({
                "eng": {
                    "Stop": [{
                        "type": "command",
                        "command": 'python3 "$HOME/opt/eng-log/scripts/eng_log.py" hook --mode agy-stop',
                    }]
                }
            }),
            encoding="utf-8",
        )
        self.assertEqual(run_find(cwd, script_file, env), hk_target)

        home, cwd, script_file, env = make_case_env("hooks-spaces")
        cfg_dir = home / ".gemini" / "config"
        cfg_dir.mkdir(parents=True, exist_ok=True)
        sp_target = write_script(home / "My Skills" / "engineering-log" / "scripts" / "eng_log.py")
        (cfg_dir / "hooks.json").write_text(
            json.dumps({
                "eng": {
                    "Stop": [{
                        "type": "command",
                        "command": f"python3 '{sp_target}' hook --mode agy-stop",
                    }]
                }
            }),
            encoding="utf-8",
        )
        self.assertEqual(run_find(cwd, script_file, env), sp_target)

        # Workspace-local .agents/skills/ discovered from nested subdir up to .git
        home, cwd, script_file, env = make_case_env("workspace")
        repo = home / "work" / "my-repo"
        (repo / ".git").mkdir(parents=True, exist_ok=True)
        nested = repo / "packages" / "app"
        nested.mkdir(parents=True, exist_ok=True)
        ws_target = write_script(repo / ".agents" / "skills" / "engineering-log" / "scripts" / "eng_log.py")
        self.assertEqual(run_find(cwd, script_file, env, workspace_path=nested), ws_target)

        # Renamed skill directory under ~/.gemini/config/skills/
        home, cwd, script_file, env = make_case_env("renamed")
        rn_target = write_script(home / ".gemini" / "config" / "skills" / "custom-eng-log" / "scripts" / "eng_log.py")
        self.assertEqual(run_find(cwd, script_file, env), rn_target)

        # End-to-end CLI log-queue without ENGINEERING_LOG_SCRIPT when installed under ~/.gemini/antigravity/skills/
        eng_dir = self.root / "eng-log-autodisc"
        self._seed_eng_log_store(eng_dir)
        (eng_dir / "pending" / f"{self.id_c}.json").unlink()
        cli_eng = (
            self.home
            / ".gemini"
            / "antigravity"
            / "skills"
            / "engineering-log"
            / "scripts"
            / "eng_log.py"
        )
        cli_eng.parent.mkdir(parents=True, exist_ok=True)
        cli_eng.write_text(
            "#!/usr/bin/env python3\n"
            "import json, sys\n"
            "from pathlib import Path\n"
            "args = sys.argv[1:]\n"
            "store_dir = Path(args[args.index('--dir') + 1])\n"
            "payload = json.loads(sys.stdin.read() or '{}')\n"
            "cid = payload['conversationId']\n"
            "(store_dir / 'pending').mkdir(parents=True, exist_ok=True)\n"
            "(store_dir / 'pending' / f'{cid}.json').write_text(json.dumps({'conversation_id': cid, 'retry_count': 0}), encoding='utf-8')\n"
            "print(json.dumps({'decision': 'allow'}))\n",
            encoding="utf-8",
        )
        cli_eng.chmod(0o755)
        cli_env = dict(self.env)
        cli_env["ENGINEERING_LOG_DIR"] = str(eng_dir)
        cli_env.pop("ENGINEERING_LOG_SCRIPT", None)
        lq = run_cli(["log-queue", "cccc3333", "--json"], cli_env)
        self.assertEqual(lq.returncode, 0, lq.stderr)
        self.assertEqual(json.loads(lq.stdout)["status"], "queued")


if __name__ == "__main__":
    unittest.main()
