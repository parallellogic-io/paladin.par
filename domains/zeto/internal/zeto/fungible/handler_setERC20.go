/*
 * Copyright © 2024 Kaleido, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on
 * an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the
 * specific language governing permissions and limitations under the License.
 */

package fungible

import (
	"context"
	"encoding/json"

	"github.com/LFDT-Paladin/paladin/common/go/pkg/i18n"
	"github.com/LFDT-Paladin/paladin/domains/zeto/internal/msgs"
	"github.com/LFDT-Paladin/paladin/domains/zeto/pkg/types"
	pb "github.com/LFDT-Paladin/paladin/toolkit/pkg/prototk"
)

var _ types.DomainHandler = &setERC20Handler{}

// setERC20Handler handles the public setERC20 function on the Zeto
// contract, which binds an ERC20 token to the UTXO token for use by
// deposit/withdraw. It is a pure public transaction: no private state
// assembly or signing is required, so the handler passes the client
// supplied function ABI and params through to be signed by the
// original sender (the contract owner).
type setERC20Handler struct {
	baseHandler
}

func NewSetERC20Handler(name string) *setERC20Handler {
	return &setERC20Handler{
		baseHandler: baseHandler{
			name: name,
		},
	}
}

func (h *setERC20Handler) ValidateParams(ctx context.Context, config *types.DomainInstanceConfig, params string) (interface{}, error) {
	var setERC20Params types.SetERC20Params
	if err := json.Unmarshal([]byte(params), &setERC20Params); err != nil {
		return nil, i18n.NewError(ctx, msgs.MsgErrorDecodeSetERC20Call, err)
	}
	if setERC20Params.ERC20 == nil {
		return nil, i18n.NewError(ctx, msgs.MsgMissingERC20Param)
	}
	return &setERC20Params, nil
}

func (h *setERC20Handler) Init(ctx context.Context, tx *types.ParsedTransaction, req *pb.InitTransactionRequest) (*pb.InitTransactionResponse, error) {
	// Public transaction - no ZKP verifiers needed
	return &pb.InitTransactionResponse{}, nil
}

func (h *setERC20Handler) Assemble(ctx context.Context, tx *types.ParsedTransaction, req *pb.AssembleTransactionRequest) (*pb.AssembleTransactionResponse, error) {
	// Public transaction - no state assembly needed
	return &pb.AssembleTransactionResponse{
		AssemblyResult:       pb.AssembleTransactionResponse_OK,
		AssembledTransaction: &pb.AssembledTransaction{},
	}, nil
}

func (h *setERC20Handler) Endorse(ctx context.Context, tx *types.ParsedTransaction, req *pb.EndorseTransactionRequest) (*pb.EndorseTransactionResponse, error) {
	return nil, nil
}

func (h *setERC20Handler) Prepare(ctx context.Context, tx *types.ParsedTransaction, req *pb.PrepareTransactionRequest) (*pb.PrepareTransactionResponse, error) {
	return &pb.PrepareTransactionResponse{
		Transaction: &pb.PreparedTransaction{
			FunctionAbiJson: tx.Transaction.FunctionAbiJson,
			ParamsJson:      tx.Transaction.FunctionParamsJson,
			RequiredSigner:  &req.Transaction.From, // must be signed by the original sender (contract owner)
		},
	}, nil
}
