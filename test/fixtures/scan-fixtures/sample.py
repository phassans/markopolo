from flask import Flask, request
import os
import json as j

class Server:
    def __init__(self, port):
        self.port = port

class _Internal:
    pass

def start_server(port):
    app = Flask(__name__)
    return app

async def load_config(path):
    with open(path) as f:
        return j.load(f)

def _private_helper():
    pass

def handle_error(err):
    try:
        raise ValueError("test error")
    except ValueError as e:
        print(e)
