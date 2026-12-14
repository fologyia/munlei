import asyncio
from unittest.mock import Mock, patch

from asgiref.sync import async_to_sync
from django.test import SimpleTestCase, TestCase, skipUnlessDBFeature

from .tempo_real import INSCRITOS, avisar_inscritos, avisar_quadro, entregar, fluxo_quadro


class FluxoQuadroTestes(SimpleTestCase):
    def test_eventos_sao_reunidos_e_inscricao_encerrada_apos_revogacao(self):
        async def verificar():
            acesso = Mock()
            acesso.exists.side_effect = [True, False]
            fluxo = fluxo_quadro("quadro", acesso)
            self.assertIn("event: quadro", await anext(fluxo))
            avisar_inscritos("outro quadro", 10)
            avisar_inscritos("quadro", 3)
            avisar_inscritos("quadro", 5)
            self.assertEqual(await asyncio.wait_for(anext(fluxo), 1), "event: quadro\ndata: 5\n\n")
            avisar_inscritos("quadro", 6)
            self.assertIn("event: acesso", await asyncio.wait_for(anext(fluxo), 1))
            await fluxo.aclose()
            self.assertNotIn("quadro", INSCRITOS)

        with patch("orbita.tempo_real.iniciar_ouvinte"):
            async_to_sync(verificar)()

    def test_sinal_de_anexo_sobrevive_a_revisao_do_documento(self):
        fila = asyncio.Queue(maxsize=1)
        entregar(fila, None)
        entregar(fila, 4)
        self.assertIsNone(fila.get_nowait())


class PublicacaoQuadroTestes(TestCase):
    @skipUnlessDBFeature("supports_transactions")
    def test_aviso_local_so_sai_depois_do_commit(self):
        from django.db import connection

        if connection.vendor != "sqlite":
            self.skipTest("O PostgreSQL usa notificações da própria transação.")
        with patch("orbita.tempo_real.avisar_inscritos") as avisar:
            with self.captureOnCommitCallbacks(execute=True):
                avisar_quadro("teste", 7)
                avisar.assert_not_called()
            avisar.assert_called_once_with("teste", 7)
