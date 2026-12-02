FROM node:22-alpine
WORKDIR /app
COPY lab.js lab.test.js ./
RUN node --check lab.js && node --test lab.test.js
USER node
CMD ["node", "lab.js"]
