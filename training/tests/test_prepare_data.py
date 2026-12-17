"""Regression tests for corpus output paths and explicitly selected data roots."""
import contextlib
import io
import json
import pathlib
import struct
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import prepare_data


class FakeArray:
    def __init__(self, items):
        self.items = items
        self.nbytes = len(items) * 2

    def __len__(self):
        return len(self.items)

    def tofile(self, path):
        pathlib.Path(path).write_bytes(struct.pack(f'<{len(self.items)}H', *self.items))


class PrepareDataTests(unittest.TestCase):
    def test_creates_parent_directories_and_accepts_explicit_data_root(self):
        with tempfile.TemporaryDirectory() as temp:
            root = pathlib.Path(temp)
            corpus = root / 'data' / 'extra'
            corpus.mkdir(parents=True)
            (corpus / 'source.txt').write_text('real text')
            (corpus / 'node_modules').mkdir()
            (corpus / 'node_modules' / 'ignored.txt').write_text('ignore me')
            stats = root / 'separate' / 'stats' / 'stats.json'
            output = root / 'output' / 'tokens' / 'train.bin'
            tokenizer = types.SimpleNamespace(from_pretrained=lambda _: lambda text, **kwargs: {'input_ids': [7, 8]})
            fake_np = types.SimpleNamespace(array=lambda values, dtype: FakeArray(values), uint16='uint16')
            args = ['prepare_data.py', '--input-dirs', str(corpus), '--out', str(output),
                    '--stats-out', str(stats), '--tokenizer', 'example']
            with patch.object(sys, 'argv', args), patch.dict(sys.modules, {'numpy': fake_np, 'transformers': types.SimpleNamespace(AutoTokenizer=tokenizer)}), contextlib.redirect_stdout(io.StringIO()):
                prepare_data.main()
            self.assertEqual(json.loads(stats.read_text())['documents'], 1)
            self.assertEqual(output.read_bytes(), struct.pack('<HH', 7, 8))

    def test_stats_only_creates_directory(self):
        with tempfile.TemporaryDirectory() as temp:
            root = pathlib.Path(temp)
            (root / 'text.txt').write_text('hello')
            stats = root / 'new' / 'stats.json'
            with patch.object(sys, 'argv', ['prepare_data.py', '--input-dirs', str(root), '--out', str(root / 'unused'), '--stats-out', str(stats)]), contextlib.redirect_stdout(io.StringIO()):
                prepare_data.main()
            self.assertEqual(json.loads(stats.read_text())['documents'], 1)


if __name__ == '__main__':
    unittest.main()
