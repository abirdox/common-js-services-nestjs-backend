# AUTHENTICATION MICROSERVICE BY 
 - [ ] TYPESCRIPT 
 - [ ] NESTJS
 - [ ] GRAPHQL
 - [ ] PRISMA
 - [ ] MONGODB
 - [ ] Dockerfile

## Current API list

- [ ] email otp
- [ ] contact(email) otp sign in provides token
- [ ] contact(email) password sign in provides token
- [ ] reauth with expired token provides new access token
- [ ] token based update password

## Possible feature

- [ ] email otp
- [ ] otp sign up
- [ ] otp sign in
- [ ] password sign in
- [ ] reauth
- [ ] update password
- [ ] forget password

# Docker Setup

`docker build -t auth-microservice .`

`docker run -p 3000:3000 auth-microservice`