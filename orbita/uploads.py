import logging

from django.conf import settings
from django.core.files.uploadhandler import FileUploadHandler, StopUpload

log = logging.getLogger(__name__)


def remover_do_armazenamento(storage, nome):
    try:
        storage.delete(nome)
    except OSError:
        log.exception("Falha ao limpar o conteúdo de um anexo do Órbita")


class LimiteDeArquivos(FileUploadHandler):
    """Interrompe os handlers que armazenam os arquivos antes de exceder o limite."""

    def __init__(self, request=None):
        super().__init__(request)
        self.total = 0

    def receive_data_chunk(self, raw_data, start):
        self.total += len(raw_data)
        if self.total > settings.LIMITE_ARQUIVO_BYTES:
            self.request.upload_excedeu_limite = True
            raise StopUpload(connection_reset=False)
        return raw_data

    def file_complete(self, file_size):
        return None
