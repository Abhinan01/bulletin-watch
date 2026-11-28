"""Connect an existing project inbox using a send-only AgentMail credential."""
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
inbox = input('Project inbox address: ').strip()
if not re.fullmatch(r'[\w.+-]+@[\w.-]+', inbox):
    sys.exit('Enter the address of your verified project inbox.')
key = getpass.getpass('AgentMail send-only API key (hidden): ').strip()
if not key:
    sys.exit('A send-only API key is required.')
with tempfile.TemporaryDirectory() as directory:
    log = Path(directory) / 'wrangler.log'
    log.symlink_to(os.devnull)
    subprocess.run(
        ['node', 'node_modules/wrangler/bin/wrangler.js', 'secret', 'bulk'],
        input=json.dumps({'MAIL_INBOX': inbox, 'AGENTMAIL_API_KEY': key}),
        text=True, check=True,
        env={**os.environ, 'WRANGLER_LOG_PATH': str(log), 'WRANGLER_SEND_METRICS': 'false'}
    )
