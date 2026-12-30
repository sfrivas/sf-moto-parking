FROM python:3.13-slim
WORKDIR /app
RUN pip install --no-cache-dir waitress==3.0.2 tzdata==2025.2
COPY --chown=65532:65532 monitor.py .
USER 65532
CMD ["waitress-serve", "--listen=*:8080", "--threads=1", "monitor:app"]
