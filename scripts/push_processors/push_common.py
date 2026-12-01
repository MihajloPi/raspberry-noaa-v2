"""Helpers shared by the Python push processors.

The caption prefix (e.g. a flag emoji) and the hashtags come from config/settings.yml
(push_caption_prefix / push_hashtags), which ansible writes to ~/.noaa-v2.conf and
scripts/common.sh exports, so every platform posts the same text.
"""

import os


def build_caption(annotation, suffix=''):
  """Return '<prefix> <annotation><suffix>\\n\\n<hashtags>', leaving out whatever is not configured."""
  prefix = os.environ.get('PUSH_CAPTION_PREFIX', '').strip()
  hashtags = os.environ.get('PUSH_HASHTAGS', '').strip()

  text = ' '.join(part for part in (prefix, annotation.strip()) if part) + suffix
  if hashtags:
    text += '\n\n' + hashtags
  return text
