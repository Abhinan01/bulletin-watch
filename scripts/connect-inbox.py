"""Prepare ignored, private upload credentials for an explicitly enabled deploy."""
import getpass
import json
import os
import re
import sys

if not sys.stdin.isatty():
    sys.exit('Run the setup command from an interactive terminal.')
url = input('Apps Script deployed web app URL (/exec): ').strip()
if not re.fullmatch(r'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec', url):
    sys.exit('Enter the deployed Google Apps Script /exec URL.')
key = getpass.getpass('MAILAPP_SECRET from Script Properties (hidden): ').strip()
if len(key) < 32:
    sys.exit('Use a random secret of at least 32 characters.')

path = '.pilot.secrets.json'
try:
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
except FileExistsError:
    sys.exit('The private upload file already exists. Move it aside privately before replacing it.')
with os.fdopen(fd, 'w', encoding='utf-8') as file:
    json.dump({'MAILAPP_URL': url, 'MAILAPP_SECRET': key}, file)
print('Saved the private upload file. Nothing was deployed.')
