# Telemetría del Historian en el dashboard de AWS

La Lambda MQTT de CLOUD-05B valida y conserva el evento canónico. DynamoDB Streams entrega los INSERT a este proyector, que escribe únicamente eventos con `environment=lab-real` en una tabla de lectura. La clave `run_id` y el orden por `received_at` permiten a la API consultar las últimas 50 lecturas sin recorrer la corrida completa. La identidad del evento hace repetible el procesamiento de un INSERT. El ACK MQTT sigue confirmando la persistencia del evento canónico. La proyección se ejecuta después.

`GET /telemetry` usa la tabla de lectura cuando `LIVE_TABLE_NAME` está configurado en la Lambda HTTP. La Lambda sigue usando la tabla histórica para `POST /telemetry`. El cliente React consulta automáticamente en modo `sim=0`; muestra «Sin lecturas recientes» si la última muestra real supera el umbral de 10 segundos, ajustable en `src/config.js` según la frecuencia de captura del Historian.

## Preparar los artefactos

Desde la raíz del repositorio:

```sh
python3 -m zipfile -c /tmp/itot-projection.zip aws_backend/live_projection/handler.py
python3 -m zipfile -c /tmp/itot-http-live.zip aws_backend/handler.py
```

En cada ZIP, `handler.py` debe quedar en la raíz. Sube el ZIP del proyector a un bucket de artefactos en la misma región con una clave que identifique la versión.

## Conectar en AWS

1. Confirma la tabla de ingesta y el rol de ejecución **de la Lambda HTTP**. Habilita DynamoDB Streams con `NEW_IMAGE` en la tabla de ingesta asignada al Historian y toma el `LatestStreamArn`. Si ya hay consumidores, coordina el uso de ese stream con el equipo.
2. Despliega `template.yaml` con CloudFormation en la misma región. Usa el ARN del stream, el bucket, la clave S3 y el nombre del rol HTTP. El stack crea el proyector, la tabla de lectura, el mapping y un permiso `dynamodb:Query` sobre esa tabla para el rol HTTP. Requiere `CAPABILITY_IAM`.
3. Actualiza la Lambda HTTP con el ZIP `itot-http-live.zip`. Agrega `LIVE_TABLE_NAME` con el valor de la salida de CloudFormation, conservando las demás variables de entorno. Configura `DEFAULT_RUN_ID` únicamente si debe cambiar la corrida predeterminada. Las rutas HTTP mantienen `AWS_IAM`.
4. Configura el exportador del Historian con la identidad y tópicos aprobados y el origen `lab-real` para lecturas físicas. Abre el dashboard en modo AWS y `sim=0` con el `run_id` de esa corrida. Consulta primero el GET autenticado y después abre el navegador.
5. Cambia una señal del PLC. Correlaciona `event_id`, `seq` y `received_at` entre el Historian, la tabla de lectura, la respuesta HTTP y el gemelo digital. Mide el retraso de la lectura visible y verifica el estado al detener y reanudar la publicación.

La tabla de lectura se llena con INSERT disponibles desde que existe el stream. Los registros históricos anteriores requieren una carga controlada si se quieren consultar. Si la proyección falla, su CloudWatch Logs incluye el número de secuencia sin el payload y devuelve el fallo a Lambda para reintento. El evento canónico se conserva en la tabla de ingesta.

Para volver a la lectura de laboratorio, retira `LIVE_TABLE_NAME` de la configuración de la Lambda HTTP y vuelve a seleccionar la corrida de laboratorio. Deshabilita el event source mapping si también necesitas pausar la proyección.
