from pathlib import Path

import pandas as pd
import pytest

from scripts.demo_reco import main, run_demo


def test_import_does_not_read_a_developers_local_file(monkeypatch):
    import importlib

    import scripts.demo_reco as demo

    def reject_read(*args, **kwargs):
        pytest.fail("Importing the team CLI must not read a local dataset")

    monkeypatch.setattr(pd, "read_excel", reject_read)
    importlib.reload(demo)


def test_missing_shared_file_has_an_actionable_cli_error(capsys, tmp_path):
    with pytest.raises(SystemExit) as error:
        main(["--excel", str(tmp_path / "missing.xlsx")])
    assert error.value.code == 2
    assert "File transaksi tidak ditemukan" in capsys.readouterr().err


def test_invalid_export_reports_required_columns(monkeypatch):
    monkeypatch.setattr(pd, "read_excel", lambda _: pd.DataFrame({"product": []}))
    with pytest.raises(ValueError, match="Kolom transaksi tidak lengkap"):
        run_demo(Path("shared.xlsx"))


def test_empty_export_does_not_crash_or_generate_replacement_orders(monkeypatch, capsys):
    monkeypatch.setattr(
        pd,
        "read_excel",
        lambda _: pd.DataFrame(
            {
                "order status": pd.Series(dtype=str),
                "item name": pd.Series(dtype=str),
                "order no": pd.Series(dtype=str),
                "order time": pd.Series(dtype=str),
            }
        ),
    )
    run_demo(Path("shared.xlsx"))
    assert "Tidak ada transaksi valid" in capsys.readouterr().out
