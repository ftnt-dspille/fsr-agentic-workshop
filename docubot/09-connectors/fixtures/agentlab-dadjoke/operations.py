"""Operation handlers for the AgentLab Dad Joke connector.

Each handler takes ``(config, params)`` and returns a JSON-serializable result.
``config`` holds the field values defined in info.json's configuration block.
"""

import requests
from connectors.core.connector import ConnectorError

DEFAULT_SERVER = 'https://icanhazdadjoke.com'


def _server(config):
    return (config.get('server') or DEFAULT_SERVER).rstrip('/')


def get_joke(config, params):
    """Return a random dad joke as ``{'joke': <text>}``."""
    resp = requests.get(
        _server(config),
        headers={'Accept': 'application/json'},
        timeout=30,
    )
    if resp.status_code != 200:
        raise ConnectorError('icanhazdadjoke returned HTTP {0}'.format(resp.status_code))
    return {'joke': resp.json().get('joke')}


def check_health(config):
    """Raise ConnectorError when the configured target is unreachable."""
    get_joke(config, {})
    return True


operations = {
    'get_joke': get_joke,
}
