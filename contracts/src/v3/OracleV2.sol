// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

library OracleV2 {
    struct OracleAttestation {
        bytes32 requestId;
        uint256 chainId;
        bytes32 questionHash;
        uint8 answerType;
        bytes answer;
        uint256 figure;
        uint64 fromBlock;
        uint64 toBlock;
        bytes32 blockHash;
        bytes32 panelJobId;
        uint16 panelSize;
        uint16 quorum;
        uint16 agreed;
        uint64 issuedAt;
        uint64 expiresAt;
    }

    bytes32 internal constant TYPE_HASH = keccak256(
        "OracleAttestation(bytes32 requestId,uint256 chainId,bytes32 questionHash,uint8 answerType,bytes answer,uint256 figure,uint64 fromBlock,uint64 toBlock,bytes32 blockHash,bytes32 panelJobId,uint16 panelSize,uint16 quorum,uint16 agreed,uint64 issuedAt,uint64 expiresAt)"
    );
    bytes32 internal constant DOMAIN_HASH = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );

    function digest(OracleAttestation calldata a, uint256 chainId, address verifyingContract)
        internal pure returns (bytes32)
    {
        bytes32 domain = keccak256(abi.encode(
            DOMAIN_HASH, keccak256("IdentityMD Oracle"), keccak256("2"), chainId, verifyingContract
        ));
        // All fields are static after replacing the dynamic answer with its hash.
        bytes32 structHash = keccak256(bytes.concat(
            abi.encode(TYPE_HASH, a.requestId, a.chainId, a.questionHash, a.answerType, keccak256(a.answer)),
            abi.encode(a.figure, a.fromBlock, a.toBlock, a.blockHash, a.panelJobId),
            abi.encode(a.panelSize, a.quorum, a.agreed, a.issuedAt, a.expiresAt)
        ));
        return keccak256(abi.encodePacked(hex"1901", domain, structHash));
    }

    function recover(bytes32 hash, bytes calldata signature) internal pure returns (address) {
        if (signature.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly ("memory-safe") {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        if (uint256(s) > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0
            || (v != 27 && v != 28)) return address(0);
        return ecrecover(hash, v, r, s);
    }
}
