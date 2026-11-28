"""Configure the signed MailApp relay in Cloudflare Worker secrets."""
import getpass
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

if not sys.stdin.isatty():
    sys.exit('Run the setup command from an interactive terminal.')
url = input('Apps Script deployed web app URL (/exec): ').strip()
if not re.fullmatch(r'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec', url):
    sys.exit('Enter the deployed Google Apps Script /exec URL.')
key = getpass.getpass('MAILAPP_SECRET from Script Properties (hidden): ').strip()
if len(key) < 32:
    sys.exit('Use a random secret of at least 32 characters.')
with tempfile.TemporaryDirectory() as directory:
    log = Path(directory) / 'wrangler.log'
    log.symlink_to(os.devnull)
    subprocess.run(
        ['node', 'node_modules/wrangler/bin/wrangler.js', 'secret', 'bulk'],
        input=json.dumps({'MAILAPP_URL': url, 'MAILAPP_SECRET': key}),
        text=True, check=True,
        env={**os.environ, 'WRANGLER_LOG_PATH': str(log), 'WRANGLER_SEND_METRICS': 'false'}
    )
