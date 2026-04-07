package main

import (
	"fmt"
	"net/http"
	"errors"
)

import "os"

type Server struct {
	Port int
	Host string
}

type Handler interface {
	ServeHTTP(w http.ResponseWriter, r *http.Request)
}

type internal struct {
	name string
}

func NewServer(port int) *Server {
	return &Server{Port: port}
}

func (s *Server) Start() error {
	if s.Port <= 0 {
		return errors.New("invalid port")
	}
	return nil
}

func helper() {
	fmt.Println("internal")
}

func HandleRequest(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		panic("unsupported method")
	}
	err := fmt.Errorf("not found: %s", r.URL.Path)
	if err != nil {
		return
	}
}
